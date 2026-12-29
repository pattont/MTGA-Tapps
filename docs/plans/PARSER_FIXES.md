# Gameplay capture implementation plan

Branch `parser-fixes`. Preserve the user's existing working tree. No changes to the running tracker or live database.

## Implementation and validation ledger

1. Keep complete log entries across poll boundaries and rotations, with bounded malformed input recovery.
2. Give capture, history and presentation a shared structured event contract. Preserve row IDs, hidden information, replay and existing console text except for corrections and missing actions.
3. Correct blocks, combat attribution, death counts, opponent scry, reused IDs, stack uncertainty, commander moves, control changes, zero stats and terminal turns.
4. Expose important token, counter, stat, attachment, library and damage events without flooding the log.
5. Add per-game capture quality, write diagnostics and timing measurements. Verify lifecycle and recovery on copies.
6. Improve Live Feed and Timeline with stable turn context, readable groups and selectable detail, preserving access to individual events.
7. Recover reliable history, distinguish missing evidence, update reference docs and tests, and automate raw fact and feed comparisons.

### Implemented on parser-fixes

The branch starts with an isolated copy of the existing source changes in
`a5696de`. The plan was saved in `50f08fe` before implementation. Review the
implementation against that plan commit. The original checkout and running
application remain separate.

| Work | Implementation and verification |
| --- | --- |
| File reader | Retain partial bytes, dates and multiline JSON across idle polls. Detect replacement and truncation. Bound malformed entries at 16 MiB. Regressions cover UTF-8 and CRLF splits, damaged JSON, the next valid entry and equal-size rotation. |
| Structured events | `GameplayEvent` carries the rendered action, actor and optional structured `ReplayFact` together. Preserve existing row IDs and printed history. Replay v4 keeps the acting controller, affected seat and owner distinct where known. Existing console baselines still pass. |
| Combat | One confirmed assignment supplies the visible row, replay and counts. Keep every attacker a creature blocked, deduplicate repeated observations per combat and support multiple arrows in replay. Require combat damage and a matching lethal or deathtouch death on the same root. Tests include extra combat, stolen creatures, ID changes and noncombat damage. |
| Other actions | Capture opponent scry counts after ability deletion, leave unknown splits unset, and keep hidden faces private. Record command returns and changes of control without adding plays. Preserve zero stats and distinguish reused IDs from transformations. Count actionless final turns. Keep uncertain stack departures distinct in capture, filters, replay and video. |
| Storage and diagnostics | Publish console lines, events and the live snapshot in the message transaction. Retain a printed-row fallback and bounded retry. Count retries, dropped events, missing facts, write errors and incomplete or summarized input per game. Show actionable notices, including live-only tracking. Store no raw log text in the quality fields. |
| Presentation | Standard retains individual actions, adds selected public facts and folds repeats, combat damage and resolutions into expandable groups. Highlights trims routine events. Detailed exposes individual rows and additional changes such as stats and shuffles. Both screens keep full turn context under filters. Preserve links, bookmarks, search and jump to live. Reset on a new game, adopt the frozen game on return and link to full history when the feed is clipped. |
| History | Migration 56 recovers recorded combat and attribution in place. Require usable evidence and an end marker for totals. Keep unsupported historical zeros out of averages. Preserve replay IDs and console text. See [the log guide](../MTGA_LOG_FORMAT.md) and [the replay contract](../REPLAY_FORMAT.md). |

### Additional findings during implementation

- A local concession could reset state before Arena delivered the last cast.
  Accept the server result immediately, with a two-second fallback. Scope late
  results to the correct match and game. Cover both paths in tests.
- Identical visible logs concealed eight differing deck assignments and two
  differing starting life totals between poll schedules. Limit reverse reads to
  the current entry's byte boundary. Freeze a completed game's metadata while
  saving, consume each submission once and accept a new Bo3 submission.
  Anchor a deferred last turn to the game's end time.
- A scry needs its own replay fact even if Arena omitted the destinations.
  Never copy an opponent's hidden card names into it. A face-down or private
  card can carry a numeric card ID. That alone cannot identify it publicly.
- A replay could lose the unknown-resolution marker when a move closed
  the stack early. Carry uncertainty through that path and stream validation.
  The timeline uses the report's wording for a game's ending.
- Test the production feed page reader including optional details and a quiet
  poll after silent rows. Only earlier public identities may label details.
  Scrub names in the Review copy of those rows as well.

### Validation record

Run `venv/bin/python scripts/check_gameplay_capture.py "<archived Player.log>"`
from an installed source checkout with Arena's local card database available.
Use an unchanged log containing complete games in saved modes. This check
runs the reader in temporary storage with Deck AI disabled. It compares one
whole read with appends of 24,573 bytes. It prints counts and exits nonzero
on differences. No log, database, screenshot or player name belongs in git.

- Nine archived files, including one without games, produced 47 games.
  Independently checked local seats, outcomes, turns, all 47 submitted main
  decks by card ID and quantity, 39 block pairs and 13 scries against raw Arena
  data. Every game had an opener. The opener identities were compared across
  runs only. The independent pair counter uses one pair per turn, so extra
  combats are tested separately with synthetic messages.
- Whole and split reads agreed on 10,318 event rows, 522 turns, 94 participant
  rows, 94 stat rows, 1,239 deck entries, 784 card summaries, 326 opening
  cards, 315 draws, 42 mulligan cards and 13 library events. Compare in
  insertion order with run-local IDs normalized and diagnostic counts excluded.
  Reassembling the feed after save in small pages matched Game Detail for
  4,371 printed actions and 1,135 public details.
- Before and after on this sample, the number of confirmed turns rose from
  521 to 522, visible block pairs from 0 to 39 and scries from 5 to 13. All
  264 attacks gained an actor. The tracker counted 23 attackers and 21
  blockers lost. Historical recovery on copies of the old captures agreed
  with fresh capture on the three combat counts for all 94 seats.
- A migrated copy of 1,424 games passed SQLite quick check and the tracker
  audit. In 314 recorded games, 164 assignments represented 162 blockers
  counted per combat. Two blocked two attackers each. The migration recovered
  38 attackers and 116 blockers lost. These samples overlap.
- On the same unmigrated copy, 117 dashboard responses were unchanged and
  41 differed only for the three combat fields with unsupported zeros and
  the added public detail rows. On a scaled copy of 2,848 games with the
  SQLite parameter limit set to 32,766, repeated dumps gave 158 identical,
  0 different. The Overview took 103 ms and All Games 79 ms on the first run.
- A local nine-game comparison during development measured 3,035 commits
  before batching and 1,741 after. The 95th percentile from the first print
  to the event commit fell from 8.05 ms to 2.33 ms. This excludes Arena's
  log latency, dashboard polling and browser rendering.
- The repository Python run passed 3,029 tests and five subtests, with one
  skip and the documented environment deselection. The offscreen menu suite
  passed 21. The focused combat and winner suite passed 275 separately.
  Frontend validation passed 2,245 tests in 228 files, TypeScript, lint and
  the production build. Vite still warns about large chunks.
- Headless Chromium checked the production build with local responses for
  the December 18 combat at 1366, 1024, 720 and 390 px. Both filter bars fit.
  With the sidebar expanded at 390 px the Game Detail page as a whole still
  extends 15 px past the viewport. The wider combat table and navigation
  need a separate small-screen pass.

### Remaining release checks

The active tracker, Arena and production database were left alone. The first
run of this branch against a database will apply migration 56. Use a backup
for release testing. Offline comparisons cannot measure live end-to-end latency
or restore details that Arena never wrote. Before release, check an installed
build on macOS and Windows during play. Confirm a normal game, Bo3 sideboarding,
a concession, a backgrounded tab spanning a whole game, bookmarks and replay
against the saved timeline. Check log rotation after an Arena restart.

### Live comparison tool

Built the [parallel validation launcher and dashboard](../PARSER_VALIDATION.md).
The current tracker keeps ownership of its database, overlay and notifications.
A separate development process follows the same log, stores its own history,
and runs a third, small reader for independent Arena facts. It joins complete
games on the raw match ID and game number. Differences are saved locally,
including changes to individual actions. Recheck late writes after 15 seconds
and run the read-only consistency audit against the test database between games.

Additional findings from the live-style rehearsal on December 19, 2026

- Arena repeated the same Mountain transfer in two diffs. A provisional
  Emptiness cast also got a fresh ID while mana was paid. The independent
  counter now recognizes both cases and keeps distinct source copies.
- Simulated writes and rotation with two recent log copies and the original
  nine saved games in a temporary database. All nine paired. Two matched,
  six improved, one required review and zero were marked as possible
  regressions. The reviewed game removed the two erroneous Emptiness
  lines from the original review. Keep them flagged for human inspection.
- Verified the nine reports after reopening, the test audit with zero
  findings, an empty live start with both real and test readers online,
  duplicate launch refusal, and clean shutdown. A background rehearsal
  inherited an ignored interrupt. Explicit signal handling fixed that.
- Chromium opened the comparison, both metric views, action differences,
  test timeline and Live Feed. Checked widths of 1390, 1024, 768 and 390 px.
  Nine new tests cover isolation, skipped or missing games, delayed saves,
  evidence and the restricted server. The full suite passed 3,038 Python
  tests with the same skip and deselection, 21 menu tests and 2,245 frontend
  tests. TypeScript, lint and production build passed.
- Still to do before release, play 50–100 genuine games across the queues,
  devices and interruptions in the release checks above. Investigate every
  unexplained loss of data, wrong result, private identity, audit finding
  or regression. Review readability side by side. The rehearsal used
  copied games and does not count toward that target.

#### Idle dashboard failure on macOS, December 19, 2026

- Reproduced the reported `EMFILE` opening `ui/dist/index.html` before a
  game. After 100 Live Feed requests the process held 103 database and
  102 WAL file descriptors. SQLite's transaction context left the file
  handles open until Python collected the connections.
- Close request readers on success and error in the live, status, overlay,
  dashboard, game share and audit paths. Keep the shared poll reader for
  change detection. Use the desktop launcher's file limit helper for
  additional headroom. Regression tests hold connections past the request
  to catch leaks regardless of garbage collector timing.
- Ran 1,000 idle Live Feed requests, 500 comparison polls and 400 other
  HTTP requests per run at limits of 256 and 64 files. At 64, cyclic
  garbage collection was disabled. Database and WAL descriptors held
  steady at three and two respectively after warm-up in both runs.
- Ran the full launcher with both limits fixed at 64 and cyclic collection
  off. After 1,000 idle refreshes, streamed a copy of the previous Arena
  log into an isolated log. Eight saved games, zero audit findings, all
  eight detail, share and replay responses successful. Ctrl+C finished
  the final comparison and the report held eight games. The primary was
  a temporary heartbeat database, so this tested capture and shutdown
  only. These games do not count toward the live trial.
- Six concurrent clients completed 3,000 requests under the same hard
  limit while the comparison monitor polled 250 times. The full suite
  passed 3,040 Python tests (one skipped and the documented deselection)
  and 21 offscreen menu tests. Black passed on changed lines.

#### First three live comparisons, December 19–20, 2026

- Reproduce the turn 11 Aang recast after a return, the cancelled turn 4
  Bitter Triumph followed by real casts on turns 6 and 12, and the turn 9
  Aven Interrupter exile followed by a misleading stack line.
- Verify the visible timeline, play counts, replay moves and independent
  cast count against the archived log. Preserve the live databases and both
  running processes. Keep unrelated disagreements visible for review.
- Older log checks also exposed a spell copy counted as a deck play, a
  public opposing spell lost on concession and a Brawl replay that dealt
  only one of four bottomed cards. Cover these cases with focused tests.

Completed on December 20 in isolated replays.

- Aang appears on turns 7 and 11. The two casts share the physical card
  but have independent stack entries. A cancelled proposal leaves no cast
  or replay move. The two confirmed Bitter Triumph casts target Voice of
  Victory on turn 6 and Starscape Cleric on turn 12. The independent reader
  reverses the cancelled attempt on Arena's rollback snapshot.
- Both stack exiles on turns 9 and 11 close on the existing move. The
  replay and video use Exiled. Confirmed counter and resolution take priority.
- A stack copy resolving adds no cast. The final public opposing spell on
  the stack survives an immediately following concession. Multiple mulligans
  now deal back every observed bottom before replaying the returns, including
  the four after a free Brawl mulligan. No hidden names are inferred.
- The recent archive had 13, 12 and 16 casts. All three replay streams passed
  validation and the scratch database had zero audit findings. Whole and
  split reads matched across 796 event rows. Live Feed pagination matched
  all 371 visible lines and 41 detail rows against Game Detail.
- Seven older archives yielded 38 saved games. Across the 41 games, the
  independent reader agreed with each game's cast total (498 combined) and
  all replay streams validated. These checks cover recorded games. The
  previously noted truncated log has no terminal result.
- A fresh comparison against the three original saves matched all metrics
  available from Arena and flagged no regressions. Keep Review for the
  changed actions and the opponent play and bounce totals after the recast.
- Tests passed on the final branch code, with 3,049 Python tests plus five
  subtests, one skip and the documented deselection, 21 offscreen menu tests
  and 2,246 frontend tests. TypeScript, lint, build and Black on changed lines
  passed. The branch dashboard retained the prior assets for open tabs.
- No live process, game history or comparison report was replaced. Relaunch
  only Parser Validation between matches to test the new code live.

#### Next six live comparisons, December 20, 2026

- Honor ResolutionComplete on pending abilities even without ResolutionStart.
  Confirm all four Monk prowess triggers and compare silent replay outcomes.
- Recover battlefield returns from public departure evidence. Count repeats
  separately, preserve genuine hand reveals and exclude costs. Verify Pond
  Prophet and both Sunshower Druid returns.
- Explain prevented life gain when Arena identifies the effect and local card
  text establishes the interaction. Preserve the actual totals.
- Keep modal choices with the confirmed spell and discard cancelled choices.
  Check both Fire Magic casts and independent modal triggers.
- Additional finding during replay verification. The turn 4 hand reveal
  printed four cards but saved zero reveal facts. Use the local seat in
  Arena's viewer list for explicit reveal proxies only. Verify both seats,
  duplicate messages, excluded viewers, face-down proxies and ordinary cards.
- Replay the archived games in isolation, compare feed and timeline, audit the
  scratch database and run regression tests. Leave both live trackers alone.

Completed in isolated replays on December 20.

- Four turn 12 prowess abilities now close as resolved exactly once.
  The nine recent games had zero unknown stack exits after replay.
  Parser Validation now reports uncertain exits even when a silent replay
  row is the only evidence. Confirmed fizzles stay separate.
- Game 4 now records three creature returns. Mistbreath Elder returned
  Pond Prophet and Sunshower Druid, then Clement, the Worrywort returned
  the same Druid again. Each move has its own arrival and the Druid keeps
  one replay identity. None of these returns adds a hand reveal. A broader source
  lookup changed some unrelated graveyard wording in older games, so the
  fallback now applies only to battlefield-to-hand moves.
- Game 4's genuine turn 4 hand reveal produced one line and four distinct
  face-up hand objects in replay. A separate two-seat regression checks
  private, hidden and stale identities, repeated messages and unrelated
  cards. A face-down return keeps its owner and move without a name or Arena card ID.
- Giant Cindermaw prevented Jeskai Revelation's four life on turn 11 of
  game 5. The explanation leaves every life line and both final totals
  unchanged. Ambiguous rules and missing local metadata remain unexplained.
- Both Fire Magic modes now follow their casts on turns 11 and 16 of game 9.
  A cancelled spell drops its choices. Triggered decisions remain independent.
- All ten independently available Arena metrics matched in each of the nine
  games. Compared to the prior test capture, games 6–8 kept identical
  visible actions and metrics. The other three new games changed only at
  the reviewed actions and counts. The original tracker still differs on
  some targets and play counts. Keep these differences visible for review.
- All 24 proxies addressed to the local player in the recent archive were
  accounted for. Twenty matched individual replay reveals and four paired
  with public returns. Whole and split reads agreed on 1,918 stored events.
  Live Feed pagination matched 837 visible lines and 121 detail rows in
  Game Detail. These comparisons check saved events, not display latency.
- The nine recent and 38 earlier games matched the independent reader's
  cast counts game by game, 566 total. All 47 replay streams validated.
  Eight temporary databases passed the audit. The previously identified
  incomplete archive still has no finished game.
- The focused suite passed 379 tests. The full run passed 3,057 Python
  tests and five subtests with one skip and the documented deselection.
  All 21 offscreen menu tests passed. Black passed on changed lines.
  No frontend code or schema changed.
- The change applies to new captures after relaunching Parser Validation
  between games. The live trackers, histories and saved reports stayed intact.

## Original review

## Player.log to Live Feed and Game Detail

Review of the working tree on December 19, 2026

**Keep the existing pipeline. Fix combat first.** Arena already supplies many of the facts players are missing. The tracker often saves them for Replay while the visible history and statistics take a different path.

### What I checked

- Ran the consistency audit on an online SQLite backup of the source tracker database. It returned no findings across 1,424 games. That audit checks database relationships and known inconsistencies. A plausible zero can still pass.
- Ran the current tracker offline with Deck AI disabled on copies of Player.log, Player-prev.log and seven older archives. Nine files contained 47 games in total, one file contained no games. All 47 produced a saved game with an opening hand and deck list. Each outcome and player seat matched the original final room result using the addressee, reserved players and winning team. This checks presence of hands and lists, not every card in them.
- Compared the nine December 18–19 games with their existing stored versions. Outcomes, turn totals and all 558 visible rows matched on turn, type, actor, text and both life totals. The Live Feed reader and Game Detail also agreed on row IDs, order, phase, step and card links. This was a comparison after save. It cannot measure live latency or catch every temporary display error.
- Inspected the shared timeline component, Live Scoreboard polling and the repository's Live Feed screenshot. Used the focused parser, tracker, replay capture and live tests (459 passed, one environment-specific test deselected) and six UI test files (33 tests passed). No live Arena session was used.
- History figures below use the 314 games with recorded replays unless otherwise stated. Older games and the 47 offline games overlap. Do not add those populations together.

### Highest priority

#### 1. Make blocks visible and correct the defense stats

In recorded history, 147 silent block rows contain 164 blocker–attacker pairs across 83 games. There are zero visible block events. All 628 player and opponent stat rows show zero blocking creatures. In the independent offline sample, Arena and Replay each contain 39 pairs, but the tracker printed no blocks.

On December 18, turn 11 of the 11:29 pm game, Hearth Elemental attacked, Unstoppable Slasher blocked, and both died. The visible feed jumps from the attack to the exchange of damage. Replay has the missing pair. The stored attackers lost and blockers lost totals are also zero across the recorded sample, including this fight.

- In `tracker_combat.py`, object-based blocks go to `_replay_observe_block_states` in `replay_capture_events.py`. The count and print path expects a separate BlockerDeclared annotation. None appeared in the sample.
- Normalize confirmed block assignments once for all three consumers. Preserve every pair, count each blocking creature once per combat, and ignore requests to choose blockers. Test repeated diffs, a double block, one creature blocking multiple attackers, changes of controller and an extra combat.
- Match deaths by the tracked object across zone ID changes. Check the cause separately. Block participation alone cannot establish a combat kill. Repair historical counts only where evidence is sufficient. Mark unreliable figures as unknown elsewhere.

#### 2. Keep incomplete entries between polls

A 55,072-byte entry from a recent log produced 19 game-state messages when read whole. In a controlled append test, a poll immediately after the header or partway into the JSON yielded zero after both reads. This is reproducible exposure to data loss. The test cannot tell how often Arena and the poller actually split writes this way.

`log_parser.py` flushes the buffer and advances the file position at temporary EOF. `log_entry.py` then ignores a continuation with no header. Keep unfinished bytes and pending dated headers, emit a completed entry promptly, and bound recovery from malformed input. Check file identity as well as length on rotation. Test byte splits including a multibyte character, CRLF, idle polls, truncated JSON, a valid next header and same-size replacement. Assert identical events in original order exactly once.

#### 3. Attribute actions from Arena facts

Of 1,549 visible attacks, 1,545 have no actor role, including all 34 in the latest nine games. The Everyone view shows them. You and Opponent filters omit them, and Game receives them. On 302 of 357 visible combat damage rows the stored seat differs from the source controller. A line saying Hearth Elemental damaged your Slasher gets filed under You because the text ends in “(your)”.

`tracker_analytics.py` infers roles from punctuation and possessives. `tracker_combat.py` also uses owner for some actions where controller matters. Store the actor, affected seat and owner separately where known. Use the source controller for actions, the affected player for a life change and the owner for deck membership. Preserve uncertainty when no actor is known. Test stolen creatures and both local seats.

### Other confirmed gaps

| Finding | Evidence and next step |
| --- | --- |
| Opponent scries | Of 13 raw scry annotations, 5 became scry events. All 8 missing ones were opponent scries. The ability was deleted in the same message and the cards were hidden. The source mapping still existed. Keep the observed ability controller through annotation processing in `tracker_event_turns.py` and `tracker_event_abilities.py`. Report public counts only. Never assume an unspecified split means kept on top. |
| False transformations and stack exits | On turn 10 of the same December 18 game, Arena reused instance 362 from Emptiness for a Godless Shrine mana ability. The log says “Emptiness became Godless Shrine (3/5)”. Emptiness then resolved as 364, returned Voice of Victory and was sacrificed. The stored rows include a false identity and an inferred fizzle. In `tracker_state_lookup.py` and `tracker_stack.py`, separate object reuse from real copy effects and reconcile a repeated cast with explicit resolution. Keep genuine countered and lost-target outcomes distinct. |
| Last turn without a visible action | In one of 47 games, Arena began turn 19 and the player lost drawing from an empty library. Turn timing and the replay end row say 19, but the game total says 18. Count confirmed turn starts independently of when a header prints in `tracker_event_turns.py` and `tracker_summary.py`. Render the ending in plain language using the wording already in `ui/src/share/endReason.ts`. |
| Missing zero stats | In 52 cast rows across 39 recorded games, a question mark appears in the power slot while the payload records a zero stat. Mossborn Hydra is stored as 0/0 on the stack and printed as ?/?. Reuse the zero-aware stat helper in cast, stack and attack labels. An absent field remains unknown. |
| Commander moves and control | An archived Brawl game has a silent Fblthp move from hand to command on turn 7 and graveyard to command on turn 11. On turn 14 the controller actually changes after Emrakul resolves. Show the confirmed outcomes as concise lines. Preserve ownership and avoid counting another cast. |

### Live Feed and saved Timeline

**Default to readable actions.** Keep the existing shared timeline, card previews, filters, bookmarks, replay links and jump to live. Use a fixed time column, a single actor label and a short action. Expand a group for full rules, individual damage events and stack order. Keep each underlying event ID available for search, bookmarks and replay.

An example from the December 18 game could read

| Time | Actor | Action |
| --- | --- | --- |
| 5:53 | Opponent | Attacked with Hearth Elemental (4/5) |
| 5:58 | You | Blocked with Unstoppable Slasher (2/3) |
| 6:00 | Combat | Hearth Elemental dealt 4. Slasher dealt 2 with deathtouch. Both died. |
| 6:07 | You | Unstoppable Slasher returned tapped with two stun counters. |

Keep individual causes and the trigger accessible inside the group.

- **Keep turn headers stable.** In `TimelineList.tsx`, filtering recalculates life from the last matching row and removes timing. On turn 14 the full view ends at 16–6, while Cast alone shows 18–20. Calculate turn owner, duration and life from the full turn, then filter the body. Show the active player on Live Feed turns as well.
- **Keep uncertainty visible.** The same component relabels an inferred stack failure as Stack Resolve while filtering by the original failure. Use one classification for the chip, search and filter. An unconfirmed outcome can say “Resolution unknown”.
- **Show meaningful changes selectively.** Recorded history includes 765 token creation rows and 1,952 counter changes outside the printed feed. Summarize related actions such as “Created two Warriors” or “Added two stun counters”. The 40 adjacent identical draw or zone lines in the offline sample all had different object IDs. Never delete repeated text as a duplicate.
- **Make returning to the tab reliable.** In `LiveLogPage.tsx`, switching away for a whole game can leave the old frozen scoreboard beside a new game's log. Adopt the server snapshot when the game ID changes. Reset filters on a new game or clearly show that they still apply. When the 600-row limit removes early events, link to the full game. Only one saved game with a game ID in this database exceeds that limit.
- **Make capture quality visible.** Distinguish Arena summarizing a message, an incomplete read, a failed database write and a mode excluded from saved history. Count drops and retries per game, and show a small warning only when it helps. Do not record raw private hands or turn every diagnostic into a feed line.
- **Measure writes before tuning.** `analytics.py` commits the console and live snapshot per printed line, then `replay_capture.py` flushes game events separately. A poll can see different points in the same action. A lock or write failure can also lose events without a visible warning. Measure commit time and feed lag on a copy, then consider publishing the snapshot alongside the completed event batch. Preserve the existing fallback for printed rows.

### Regression checks to keep

Use small anonymized fixtures from these cases. Compare raw facts to stored facts and visible rows separately. Test the same log whole, in ordinary bursts and split inside individual messages. Check seat, result, confirmed turns, card identities, blocks, scries and both players' totals. Compare fresh Game Detail with a client that followed deltas, including corrections, a hidden tab and a new game. A clean database audit and two matching screens are useful checks, but shared omissions require independent evidence from Arena.

## Replay fidelity — December 21

Use the nine archived Bo3 games and focused anonymous regressions. Keep live
output familiar. Preserve observed changes independently of rules text and
never guess hidden identities, missing costs or why an effect happened.

- [x] Identity across summarized casts. Connect a confirmed spell to its
  observed origin, preserve confirmed trigger/untaps, leave ambiguous gaps.
- [x] Dynamic permanents. Follow temporary face, type and current stats on
  the same battlefield object through changes and reversions.
- [x] Abilities and mana. Keep observed changes on lands and other permanents
  plus source payment detail in Replay. Keep routine details out of the feed.
- [x] Generic movement (first fix). Check the battlefield-to-hand return
  across a face change and matching reveal, including unknown categories.
- [x] Board validation. Test actual zones, uniqueness, type, stats and
  event order at checkpoints, including the deciding game's turns 9, 17
  and 23. Run Python and UI checks and reprocess archived games in isolation.

Also check the validation tool against submitted post-board lists. Record
any additional fixes, evidence and remaining gaps here. Do not migrate
history or restart the active trackers.

### Replay verification and additional fixes

- Game 8, turn 15. The unfamiliar category `BeamMeUp` is a confirmed
  battlefield-to-hand return. Match the public departure and reciprocal
  reveal once. Avatar Roku returns as The Legend of Roku on the same
  object, with the enchantment face and no creature stats. Exclude this
  cost from bounce totals. Check public and excluded viewers separately.
- Game 9, turn 9. The Swamp gains a mana ability and pays two colorless.
  The viewer keeps it separate from ordinary Swamps. The ability later
  leaves. Payment detail stays in Replay.
- Turn 17. Arena summarized the cast update. The request and resolution
  reconnect the exiled card through the stack, eight confirmed untaps,
  battlefield and graveyard. The inferred stack step is labeled. Exact
  payment taps remain unknown. Turn 23 has three confirmed untaps and
  Hall of Echoes in the creature row as a 12/12. Test reversion separately.
- Additional fix. Parser Validation now uses outgoing sideboard submissions
  ahead of Arena's offers. Nine main decks and five sideboards matched.
  It checks public identity changes and battlefield returns by turn,
  validates streams and flags suspected duplicate cards left in exile.
- Two complete archives gave 18 games, 25 checked changes and 4,447
  reducer steps without duplicate zone membership. The separate partial
  archive ends during turn 5 and has no result to compare.
- No card-specific rules, database migration, live history rewrite or
  restart. Older rows may lack the evidence needed for these corrections.

### December 21 test results

- Full Python run in isolation passed 3,067 tests with two skips and the
  standard environment deselection. The offscreen desktop run passed 21.
  After the last refinements, all 431 targeted tests passed in this checkout.
- All 2,247 frontend tests passed with four workers and a 20 second
  timeout after six timing failures under concurrent load. TypeScript,
  lint and production build passed. Verified both HTML entry points.
- Final branch check of the Bo3 archive matched 2,263 stored events
  between whole-file and burst ingestion. Live Feed and Timeline matched
  on 1,005 visible lines and 144 details. Both complete archive databases
  passed the read-only audit. No live game or fresh install was required.

## Integration checkpoint — December 22

1. Preserve the replay work on parser-fixes. Combine it with a source-only
   snapshot of the current main worktree on parser-integration, using the
   original pre-parser baseline to separate shared edits. Leave main alone.
2. Preserve both existing migration 54 histories. Test a fresh install, a
   pre-54 upgrade and copies of both real databases, including repeat startup.
3. Distinguish unfinished archive tails from missing completed games.
4. Run backend, UI and historical comparisons on the combined source.
5. Keep the live comparison history. Review new captures toward 50 games
   and verify installed builds on both platforms before release.

### Integrated candidate

- Preserved replay changes in `278fe10` on `parser-fixes`. The integration
  branch combines this with `f6fc7d1`, a local source snapshot of main's
  working files based on `a5696de`. The separate main checkout still has
  those uncommitted changes. Compare against the snapshot when reviewing
  parser work. Reconcile any later main edits before a final merge.
- Resolved eight conflicts. Retained a single read transaction and explicit
  connection close for audits, both review events and proposed casts, and
  both sets of timeline and review controls. Quiet Live Feed polls now keep
  final life totals for the same game while refreshing its reviewed deck.
- Main keeps migration 54. Migration 55 adds capture columns and corrects
  historical combat. A parser-only v54 database first receives the missed
  review conversion inside the same transaction. Tested pre-54 and both v54
  layouts with an injected failure, rollback, retry and a second startup.
- SQLite online backup copies of both databases upgraded and reopened. The
  main copy kept 1,442 games and 189,746 event rows. The comparison copy
  kept 18 games and 4,185 rows before startup cleanup. Checked game IDs,
  outcomes, turn counts, replay row IDs, printed text, deck lists, review
  picks, catalog entries, bookmarks and notes. No new foreign key exceptions.
  Existing session references include blank IDs on silent replay rows and
  one old missing session with four unassigned events and 3,644 console
  lines. Leave these out of the parser upgrade. The normal database passed
  the tracker audit on its copy.
- The shadow copy's one interruption on turn five was present before the
  upgrade. Startup recovery on the copy wrote a backup and removed the
  57 unfinished events. All 4,128 event rows belonging to completed games
  stayed identical. The next pass removed nothing and the audit was clean.
- The archive checker distinguishes an open tail from a lost completed
  game, including a terminal diff without a match ID. Replayed ten archives
  as whole files and 24,573-byte bursts. All 56 distinct completed games
  agreed on both paths, including 56 decks, five submitted sideboards,
  47 block pairs and 30 checked board changes. The comparison covered
  13,165 event rows including 62 in the partial archive. The feed matched
  5,638 visible lines and 1,316 detail rows on saved games.
- A fresh comparison with the original tracker for the 18 recent games
  flagged 15 for review, two matches, one improvement and zero possible
  regressions. Independent Arena checks agreed. Action differences included
  added targets, changes to stack detail and order, confirmed returns and
  recasts. For example the turn 11 recast of Unstoppable Slasher and the
  subsequent Captain James T. Kirk both appear. Keep the original comparison
  reports separate from offline reruns. No flag was suppressed.
- Python suite passed 3,137 tests and five subtests with one skip and the
  documented deselection. All 28 offscreen desktop tests, 2,277 frontend
  tests, TypeScript, lint and dashboard build passed. After the final
  terminal-evidence changes 300 focused tests passed. Checked Live Feed
  and Game Detail in Chromium at 1400 and 390 px in dark and light themes.
  Standard, Highlights, Detailed, Roku search and keyboard focus worked.
- Remaining live checks use the parser-integration launcher. The copied
  comparison history starts with 18 earlier live games. Offline reruns do
  not add to that count. Target 32 more complete live comparisons, including
  Bo3, background and interruption checks. Review differences before merging.
  Installed macOS and Windows play tests remain for release.

## 0.9 integration — December 23

1. Integrate the latest local main source without changing the running tracker.
2. Reserve migration 55 for match archetypes. Use 56 for capture and handle
   databases where 54 or 55 represented earlier parser work.
3. Exercise the 0.8.0 release schema, both development histories, write paths,
   recovery and repeat startup on isolated copies.
4. Rerun the backend, dashboard, desktop and historical comparisons.
5. Validate 5–10 representative live games on the integrated build before
   merging into main. Offline replays do not satisfy this last check.

### 0.9 integration results

- Combined main snapshot `1a4ec20` and the parser candidate. Migration 55
  handles match archetypes. Migration 56 checks both earlier development
  histories before adding capture fields and recovering combat. A forced
  failure rolls back the missing review or archetype repair with capture.
- Built a nine-game database using the v0.8.0 tag. Upgraded it and SQLite
  online backups of main (1,442 games) and Parser Validation (18 games).
  Each passed integrity checks and the tracker audit, kept outcomes, turns,
  event IDs, visible text, decks, notes and bookmarks, and added no foreign
  key exceptions. A second startup preserved stats and participants.
  On each copy a new test match saved both stats rows, the expected result,
  deck, opening hand and 114 timeline lines. The live status write succeeded.
- Verified 56 completed archive games, 13,165 events across both complete
  and partial logs, 5,638 visible lines, 1,316 detail lines and no missing
  finished games. One unfinished tail remains separate.
- Retained main's polling backoff, paused feed and result actions. Kept
  older corrections on tab return and after game end, plus capture notices
  and full timeline links. Checked both views at 390 and 1400 px in both
  themes. All 2,312 UI tests, TypeScript, lint and production build passed.
- The release decision uses 5–10 new live games on this build in place of
  the earlier 50-game suggestion. Count neither old reports nor archived
  input. Include Best-of-3 and a longer game. Keep the normal app running.
- Python passed 3,155 tests and five subtests with one skip and one
  environment-specific deselection. All 28 offscreen menu tests passed.

## December 24 live review

Nine games across five matches met the live sample target. Both databases
passed audit. Check these fixes on the same input before merging.

1. Cancel an unconfirmed spell when Arena assigns its proposed stack ID to
   a different object. Verify the retry's turn, target and cost, and correct
   the independent cast count.
2. Keep pending triggers out of the feed, replay and stack stats until Arena
   puts them on the stack or reports their resolution. Keep unknown exits
   for actual stack entries.
3. Distinguish a confirmed concession before either hand was dealt from a
   missing opening hand or timeline. Test the live and archive checks.
4. Recheck individual casts and replays in the nine games, run archived
   log comparisons and the backend and desktop suites. Keep saved games
   and prior comparison reports unchanged.

### Verification against Arena and the previous build

- All 104 confirmed spells in the nine live games now agree with Arena by
  player, turn and card. Break Under Pressure has one cast and resolution
  on turn 15, the opponent target and payments from two lands. The skipped
  rollback on turn 14 no longer makes the unrelated return confirm a cast.
- Both pending Nova Hellkite triggers disappeared before reaching the stack.
  The other two reached the stack and resolved against named targets. The
  nine replays validate with zero uncertain exits. The six-second win has
  both empty hands followed immediately by a concession and one saved ending.
  It compares as a match. Partial hand evidence, a skipped state or no saved
  ending still requires review.
- In the offline comparison to the regular tracker, six games still ask for
  review, two match and one improved. No regressions. The remaining flags
  cover changed actions and card counts, including actual recasts and an
  undone removal attempt. Preserve those differences for review.
- Replayed 12 archived logs in one pass and in 24,573-byte chunks. All 65
  complete games and 15,201 event rows agreed, including 6,517 visible rows
  and 1,524 details. One unfinished tail was excluded. No missing games.
  Compared with the prior build, every result, game length, turn count,
  submitted list and opening hand stayed the same. Six unconfirmed exits
  disappeared. Three pending triggers were still waiting at game end and
  never entered the stack. The three remaining uncertain exits in older
  games have no resolution annotation. Keep them uncertain.
- Both replay databases for the nine games passed the tracker audit.
  Python passed 3,159 tests and five subtests with one skip and the
  documented deselection. All 28 offscreen desktop tests passed. Black
  and whitespace checks passed. No UI or database schema changes.

### December 26 replay review

- Detect public controller changes on the same permanent even when Arena
  omits the return annotation. Verify the next attack against the board.
- Capture targeted triggers on the stack before responses and retain
  their targets and resolution order.
- Preserve unresolved items at game end. Check the comparison tool and
  replay all six games in whole-file and split reads.

### December 26 verification

Tested the parser-integration working tree based on cf07f0d, including
the existing local test coordination changes. Used private temporary
databases throughout. Kept the running readers and saved games unchanged.

- Game 3, turns 6–7. The Wrath of Khan and Zack Fair target the same
  Samut. Zack Fair resolves first. One public control change appears in
  each direction, with the second before the opponent's attack. Neither
  change adds a play.
- Across five games, nine late notes became nine targeted trigger pushes
  with nine observed resolutions. The six feeds gained seven visible
  lines in total. A further check caught Thor entering the stack while
  selecting a target and four older examples with modes chosen first.
  Preserve submitted targets across these message boundaries.
- Game 1, turn 10. Impractical Joke remains on the stack at concession.
  Both explicit and missing game-end rows have regression coverage.
  The six games have 185 pushes, 184 resolutions and zero uncertain exits.
- Both scratch databases for the six games passed the database audit.
  All 1,357 events matched between reads, including 622 visible lines.
  Against the previous capture, all compared tables outside game_events
  agreed, including results, turn timings, hands, decklists and card stats.
- Eleven archived logs yielded 53 completed games. Whole and 24,573-byte
  reads agreed on 12,378 events. The live feed and timeline checks covered
  5,321 visible events and 1,384 details. All 104 checked replay changes
  agreed with Arena. No missing games or stream errors.
- Python passed 3,169 tests and five subtests with one skip and the
  documented deselection. All 28 offscreen menu tests passed. Formatted
  the changed Python lines at 100 columns. No UI or schema changes.
  Next live check starts with a fresh Parser Validation process between
  matches. Older captures retain their original recorded events.

## December 27 evidence audit and stabilization

Continue in `parser-integration`, the current comparison checkout.
The [audit and stabilization checklist](PARSER_STABILIZATION.md) records
the seven capture rules adopted in AGENTS.md, the December 27 findings,
additional archived and synthetic cases, baseline tests and release checks.
Keep mechanic-specific expansion on hold while addressing those findings.
The audit replayed 60 completed games offline. They do not count toward
the live trial. All seven findings now have candidate changes and permanent regression
coverage. See [implementation and verification](PARSER_STABILIZATION.md#implementation-and-verification)
for the simplification, additional findings and results. The new build needs
its own live trial and installed-platform checks before release.
