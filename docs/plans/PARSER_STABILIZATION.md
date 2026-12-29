# Parser stabilization and evidence audit

December 27, 2026 · [Gameplay capture plan](PARSER_FIXES.md) · [Parallel validation](../PARSER_VALIDATION.md)

**Offline integration passed on December 29.** [Local integration for 0.9](#local-integration-for-09)
supersedes the earlier plan to keep the parser separate for another live trial.
The original audit and trial results follow. Keep mechanic-specific features on hold.

## What was checked

Reviewed the parser-integration working tree based on `cf07f0d`, including the
December 26 changes. Used `1a4ec20` as the pre-integration source comparison.
Followed log entries through GRE dispatch, identity and stack handling, event
storage, feed, replay stream and viewer, analytics, Coach and validation.

- Compared Python string literals in 47 relevant modules with 19,226 distinct
  case-folded titles from the local Arena database. Inspected identifier
  comparisons, English text checks and keyword tables, and scanned quoted
  strings in 73 replay UI files outside tests and fixtures. I found no live
  dispatch keyed to a particular printed card. Matches included zone categories,
  basic land types, keyword labels and legacy token vocabulary. This is a
  local snapshot and a heuristic search. It cannot exclude every dependency.
- Replayed 12 private archives into disposable databases with network access
  to card lookups disabled. Matched 60 distinct completed match/game pairs
  against final room evidence. All 60 streams passed structural validation.
  The normal run stored 13,840 event rows. This sample includes the latest
  seven games. It is a different archive selection from earlier plan entries.
- Repeated with only the two singular ability-text lookups returning no text.
  Kept name, type and ability-category lookups intact. This isolates one
  dependency and does not simulate every possible missing database failure.

| Recorded fact | Normal | Ability text unavailable |
| --- | ---: | ---: |
| Spell pushes | 744 | 744 |
| Trigger pushes | 756 | 0 |
| Activated ability pushes | 112 | 0 |
| Damage dealt, summed across seats | 937 | 937 |
| Cards drawn, summed across seats | 875 | 875 |
| Life paid, sum of known values | 178 | 178 |

Results, turns and per-game `capture_json` matched across the two runs.
The selected turn, seat, object, zones, amount, power, toughness and type
fields for moves, counters, stat changes, attacks, damage, life, taps,
untaps and ability-set updates also matched. This comparison does not prove
every source, target or payload was correct. The 868 missing pushes happened
only in the deliberate failure test. No extra capture warning distinguished
that run. The independent replay comparison did flag differences.

In the latest seven alone the normal run recorded 90 spell pushes, 72
triggers, six activations, 28 P/T updates and 14 counter events. Spell, stat
and counter counts survived the failure test. These games were all Bo1.
The earlier per-cast review matched 90 committed casts by seat, turn and card.
The checker still flags one attempted cast. No clean live streak is claimed.

## Findings and acceptance tests

Priority reflects the potential effect. Archived examples establish actual
behavior. Synthetic probes establish reachable code paths with controlled
inputs, without claiming Arena emitted those inputs in a real game.

### 1. Guard card identity before producing text — high, synthetic

`replay_capture.py:_replay_card_payload` hides an opponent's private or
face-down identity. `tracker_zone_transfer_extras.py:_handle_extra_zone_transfer`
looks up the group ID separately. With a synthetic opponent ManifestLike
transfer carrying a valid group ID, both a face-down object and a private
object produced a named visible line while the structured move withheld
the name and ID. The seven named manifests checked in the archives all
belonged to the player. No opponent disclosure was established there.

Use one visibility decision for the line, stored fact, card links and
downstream consumers. Preserve the player's permitted knowledge. Test
public, private, hidden and face-down inputs with IDs still present, with
and without explicit viewers, plus a later reveal. Inspect text, payloads,
links, replay without hindsight, exports and Coach. A later reveal must
never disclose the earlier face.

### 2. Separate observed stack items from readable labels — high, measured

`tracker_event_abilities.py:15–145, 231–281, 745–755` gates registration
on `_should_log_ability_text`. It also uses a bullet and the English word
“target” to decide when to wait for modes. `tracker_event_client_actions.py`
skips mode descriptions it cannot name. `tracker_stack.py:_register_stack_item`
updates counts and requests the replay push only after the label path.
The underlying text dependency predates integration.

Record a confirmed stack object once by identity with controller, source,
available ability ID and submitted targets. Allow unknown kind or label.
Use the observed stack and action evidence to distinguish routine mana
production from items on the stack. Never turn every ability creation into
a trigger. Keep noisy facts silent. Preserve mode IDs when available.
Run identical input with absent, renamed and translated text and with
unrecognized IDs. Require identical confirmed facts, actor and counts.
Only labels and optional explanations may differ.

**December 27, game 1, turn 11.** The last public stack contained three
triggers. One remained in target selection and only two were captured.
Preserve a publicly stacked item while selection is open. Attach submitted
targets later without a second push. A pending-zone-only deletion remains
silent. Test submission, cancellation, responses, concession and reused IDs.

### 3. Require evidence for stack outcomes — high, archived and synthetic

- **Game 5, turn 20.** Bloodghast began resolving and Arena requested an
  optional action. Concession followed before completion. Both trackers
  marked it resolved. No return to the battlefield was recorded.
  `tracker_event_abilities.py:283–342` treats ResolutionStart as success
  for spells and abilities. `scripts/parser_validation/replay_checks.py:109–123`
  accepts start or completion when counting targeted resolutions. The same
  assumption on both sides can pass validation.
- **Older archive, turn 10.** Of 1,584 stream resolutions, one had no
  matching stored resolution for its stack ID. Arena state 240 showed
  Jeskai Revelation resolving and returning Voice of Victory from stack
  to hand. Voice was cast again later. The stored move was correct.
  `replay_builder.py:_close_for_object` also emitted a resolution for Voice
  on that move. The default existed before integration. Checking row
  correspondence alone cannot catch premature resolutions already stored.
- Synthetic current-version rows with an unclosed trigger followed by a
  later turn, an open spell crossing turns, or an unknown stack departure
  each produced a successful resolution. All three passed stream validation
  and the comparison's stream-problem check. See `replay_builder.py:1349–1358,
  1618–1625, 1650–1665`. The existing immediate-resolution builder test
  explicitly enshrines one fallback.
- `tracker_zone_transfers.py:_note_spell_left_stack` interprets every
  missing, empty or nil category as lost targets. The reviewed Multiply
  by Zero case fits that explanation. The category alone cannot establish
  the cause for an unfamiliar interaction.

Record a start separately from a confirmed completion. Require a matching
completion or an unambiguous Resolve transfer, handling either order once.
A confirmed return, exile, counter or unknown departure closes the item
with that evidence. Leave items still present at concession open. A later
turn can clear stale items without awarding a resolution. Test the full
sequence by stack ID, including recasts and two identical names. Preserve
legacy readability with explicit uncertainty. Update the [stream contract](../REPLAY_FORMAT.md)
before changing outcomes or payloads.

### 4. Preserve actor and targets through every reader — high, mixed evidence

- A synthetic activation with controller and acting seat 2, source owner 1,
  produced “Opponent” and stored seat and controller 1. The same activation
  with owner 2 read correctly. `tracker_event_abilities.py:_handle_user_action_taken`
  takes the source owner, while trigger creation already checks controller.
  Prefer the acting seat and ability controller at action time. Keep card
  ownership separate for deck attribution. Test control changing again before
  resolution, both local seats and delayed activation costs.
- Five pushes in the latest seven saved games had `target_seats`. All five
  retained log text but none carried a structured seat target in the built
  stream. `replay_capture.py:1056–1071` and `game_share.py` support seat
  targets. `replay_builder.py:_on_stack_push` forwards only object targets
  it can place. Validation reads the targets from storage. Test seat-only,
  object-only and mixed targets from raw message through the stream.
  Preserve redaction and avoid inferring a target from prose.

### 5. Keep proposed and committed casts distinct — high, mixed evidence

**Game 7, turn 7.** The local Bitter Triumph attempt stopped during an
additional cost. Treasure was sacrificed, but the spell was never committed.
`scripts/parser_validation/evidence.py:218–293` counts transfers early and
backs out some cancellations. It reported nine casts against eight confirmed.

A separate mirrored synthetic test using the existing final-stack concession
fixture produced one opponent play and zero local plays with the same
evidence relative to each seat. `tracker_casts.py:22–36, 107–128` explicitly
promotes the opponent's public proposal on adjacent game over. Public
visibility and payment confirmation answer different questions.

Keep public proposals available to replay without inflating play totals.
Test both seats with and without submission, rollback, reassignment, a
confirmed departure and an interrupted cost. Independently check each
cast by actor, instance, turn and commitment evidence. Preserve payments
Arena actually reported. Keep validation independent of the production
decision function.

### 6. Bound recovery after missing messages — medium, synthetic

After a client activation and a summary, a matching ability completion
with no battlefield or life listing produced a battlefield-to-graveyard
sacrifice and changed life from 20 to 19 in the fetch-land fixture.
`tracker_event_hidden_activations.py:108–149, 165–211, 242–284` reads
English costs and can accept a sole unidentified affector. Missing
battlefield evidence passes the sacrifice check. The inference changes
live state, paid-life stats and replay. The result may be plausible.
The exact destination and payment were not observed.

Keep the client request and confirmed activation. Reconcile each effect
against the next authoritative snapshot or matching annotation separately.
Preserve an unknown payment or destination across replacement effects,
an unchanged life total and unrelated intervening actions. Retain the
confirmed summarized-search fixture and guard against double counting.
Keep bounded summary recovery for recasts from exile, paired identities
and explicit untaps in `replay_fidelity.py` and `replay_cast_recovery.py`.
Keep its inferred timing visible and reject ambiguous copies.

### 7. Preserve unfamiliar movement and simplify presentation — medium

`tracker_zone_transfers.py:1291–1315` already settles a move even if no
handler prints it. A synthetic new category retained object and endpoints
as a silent move with unknown reason. The original category was lost
from the fact. Of 67 unknown-reason moves in the archive, 53 had visible
lines. These include categories the text formatter understands. An unknown
reason is not a missing move count.

Preserve a bounded category code where safe alongside normalized endpoints.
Use a single endpoint mapping for known movements and generic fallbacks.
Keep optional Surveil, Warp and ManifestLike wording when explicitly named
by Arena. Test unknown categories, missing objects, hidden origins, library
moves and repeated updates. Show the public physical change in Detailed
when useful. Leave routine detail out of Standard.

**Game 3, turns 3–4.** First-seen cards lacked Live Feed links until game
save. `live_api.py:_feed_page` and `dashboard.py:_timeline_cards` should
also use currently visible facts without looking ahead. Test a fresh
database, corrections, card hover and saved timeline parity. This is
presentation work and can wait until identity filtering is shared.

## Which complexity earns its place?

| Area | Decision |
| --- | --- |
| Input and game boundaries | Keep bounded partial entries, deduplication, timestamp handling, changing seats, deck submission checks, Bo3 boundaries, terminal evidence and interrupted-save protection. These compensate for the log transport and lifecycle. |
| Physical objects | Keep root IDs across legitimate renames, reuse detection, owner versus controller, turn-local reveals, public transformations, explicit zero values, and missing versus empty snapshots. Test new IDs and a missing intermediate state. |
| Stats and counters | Keep `replay_capture_events.py:_replay_diff_object` and `_replay_counter` independent. A 2/2 becoming 3/3 is a P/T observation. Only record a counter when observed. Never add a counter bonus to an observed total. The viewer already separates these in `applyEvent.ts`. No Prowess handler is needed. |
| Combat and life | Keep observed block pairs, DamageDealt, paired state-based deaths, total changes and separate payments. Preserve unknown causes. Compare live and historical combat recovery with shared examples while keeping the independent checker separate. |
| Feed and stored history | Keep one message transaction, silent facts, stable row IDs and shared `public_details`. `GameplayEvent` still carries prose and an optional fact. Replace style-based row attachment (`_ACCEPT_STYLES`, `_replay_attach`) incrementally by passing the fact with the action. Start with abilities. Preserve bookmarks and printed output. |
| Rules text | Move the narrow English prevented-gain explanation in `tracker_event_life.py:14–88` to optional presentation or omit the estimate. Arena's DisqualifiedEffect alone gives no amount or recipient. Do not grow a phrase list. |
| Analytics | Keep role estimates in `removal_classifier.py` separate from observed removals. A cleared creature census by next turn (`tracker_stack.py:246–317`) and a land arriving before a deadline (`tracker_zone_transfers.py:531–583`) cannot prove causation. Isolate these estimates and test intervening unrelated actions. Never use them to reconstruct a play. |
| Replay and Coach | Keep older text reconstruction isolated. Audit `RecordedBuilder.run` repairs individually before applying them to v4 rows. Gate obsolete draw and attacker text repairs by evidence/version. Keep printed keywords, attachment estimates, exile castability and token vocabulary as presentation hints. Never use them to generate an effect. Keep Coach evidence chronological and visibility-limited. |

## Stabilization sequence

1. **Pin the failures.** Add minimal anonymized fixtures for items 1–6 and
   the two presentation cases. Pair each positive test with absent or
   conflicting evidence. Include a changed name, an unfamiliar group ID
   and unavailable text. Keep private archives out of Git.
2. **Protect identity and fix evidence checks.** Verify seat, target and
   outcome by ordered instance, including unclosed items. Distinguish a
   game-ending decision, an abandoned attempt and an actual resolution.
   Do not change the expected evidence to match a candidate discrepancy.
3. **Correct capture and replay in small changes.** Preserve one source of
   confirmed events, then fix stream consumption and remove unsupported
   fallbacks. Check existing history and fresh capture separately. Avoid
   rewriting stored rows or adding a second parser. Defer cosmetic changes.
4. **Measure by build.** Report distinct completed eligible games, coverage
   by format, independent checks, unresolved differences, candidate-only
   regressions, inherited defects, repeat failures and missing evidence.
   Keep an explicit reason for exclusions and track unknown outcomes
   separately from failures. Never count repeated offline runs as new games.
5. **Release checks for 0.9.** Run the [offline gameplay checks](../PARSER_VALIDATION.md#offline-gameplay-checks)
   against 101 distinct games including eight sideboard comparisons.
   Require zero unresolved confirmed gameplay regressions, hidden disclosures,
   lost or duplicated games, incorrect results or deck attribution, crashes,
   structural replay errors and database integrity failures. Review every
   apparent regression and report gaps in mode coverage. Verify both platform
   packages and the restart, timing and dashboard checks. Future live play
   can provide new evidence without a fixed game quota.

## How to repeat the audit

Use the integration checkout and its Python source path. On macOS follow
the shared foreground check guidance in AGENTS.md for bulk runs. Use
disposable databases, disable external calls and use completed local logs.
Run `scripts/check_gameplay_capture.py` for whole versus split reads.
For the distinct metadata experiment, call that module's `replay(log,
directory)` twice with separate fresh paths under a temporary directory.
In the second run only, use `unittest.mock.patch.object` on
`CardDatabase.get_card_ability_text` and `CardDatabase.get_ability_text`
with `return_value=None`. Group `stack_push` by payload `stack_kind`.
Join results by raw match and game number, compare the fields above and
check each stream resolution against stored closes by game and stack ID.
Trace unmatched events to raw annotations. A valid stream can still tell
the wrong story.

The focused baseline passed 508 tests across `test_capture_upgrade`,
`test_replay_capture`, `test_replay_builder`, `test_tracker_combat_winner`,
`test_hidden_activation`, `test_parser_shadow`, `test_replay_stream`,
`test_log_replay` and `test_replay_reconstruct`. Synthetic probes used
the existing `started_tracker`, hidden-activation and `_Rows` helpers.
They were exploratory and are not yet permanent regression tests.

## Implementation and verification

December 27, parser-integration working tree on `cf07f0d`. Changes apply to
new captures. Leave the primary tracker, existing histories and the database
schema alone. The findings above are the pre-fix baseline.

| Finding | Candidate behavior | Checks |
| --- | --- | --- |
| 1. Visibility | Strip unavailable faces before snapshot lookup, display and replay. Keep local permissions and explicit reveal proxies. A later reveal no longer rewrites an earlier unknown target. | Private, hidden, face-down and restricted viewers, public reappearance, live row and saved text tests |
| 2. Stack entry | Register by instance on public stack evidence. The push travels with the action. Descriptions may be absent or translated. Keep pending-only cancellations quiet. Keep selected mode IDs with the confirmed action. | Public selection, no text, translated text, unknown ID, delayed costs, pending deletion, mana, response and rollback cases |
| 3. Resolution | Store starts separately. Require completion or a Resolve transfer. Exile and counters have their own exits. Unknown departures carry uncertainty. An unfinished stack at concession stays open. | Repeated completion, start only, explicit movement, closed and open items, recasts and stream correspondence |
| 4. Actors and targets | Acting seat and ability controller outrank ownership. Forward player and object targets, including later submissions, through storage, stream, viewer and arrows. Skip duplicate submissions. Keep unassociated mode targets off individual labels. | Both local seats, changing control, mixed targets, submission order, wrong target and response tests |
| 5. Commitment | Unpaid public proposals can appear in replay without deck credit. Apply the same rule to both seats. Independently compare numbered public casts by turn, actor, instance and card. | Mirrored concession, rollback, source reuse, additional cost, equal totals with a changed actor and recast cases |
| 6. Missing messages | Confirm the activation separately from each cost. Require corroboration for recovery. A retired instance can leave play with unknown destination. Use observed life totals, leaving unsupported payment unknown. | Summarized search, unrelated prompt, ordinary action, missing battlefield and unchanged total cases |
| 7. Presentation | Preserve bounded unfamiliar movement codes. Share endpoint-based returns and public Detailed rows across the two feeds. Link the visible card on its own row before history is saved. | Unknown moves with and without visible faces, first sighting, reveal, return and incremental feed comparisons |

### Simplification and additional findings

- Removed the English prevented-gain estimate, card-text cost parsing,
  target-name rewrites and English mode gating of confirmed pushes.
  Stats and counters remain independent observations. No named mechanic
  handler or card-specific rule was added.
- A stack submission already present on the push needs no second target
  event. Player targets count against stack grouping and use the existing
  seat arrows. Keep display wording for ordinary plays.
- Limited echoed activation, attacker, draw and printed-text exile host
  repairs to recordings before version 4. Keep the older fixtures and
  explicitly test current evidence without an inferred exile host.
- Require matching source departures for a threshold wipe estimate.
  Subsequent land drops describe a two-turn window. These statistics
  cannot establish why a land arrived or reconstruct a missing action.
- The validator keeps unknown outcomes distinct from mismatches, checks
  stack correspondence and groups the live ledger by source fingerprint.
  A shared error, exclusion or offline rerun cannot add to the clear run.
  Apparent regressions still need inspection. No automatic release decision.

### Verification results

December 27 · candidate source fingerprint `0.8.1.dev79+b8f36c6fcdf1`.

- **Offline capture.** All 60 distinct completed games across 12 private
  archives matched by raw match and game number. Checked 60 submitted lists,
  four sideboards, one ending before the deal, 863 board changes, 42 block
  pairs and 18 scries. Whole reads and 24,573-byte chunks agreed on 15,540
  event rows and the compared summaries. The run included 6,155 visible
  rows and 1,515 optional details. No missing games, structural replay
  errors or comparison errors were reported.
- **Missing text.** Both runs recorded 759 triggers, 113 activations and
  745 spell pushes. Two normal-run proposals illustrate why a push alone
  cannot count as a play. Selected structured facts agreed across the runs,
  including turn, actor, controller, source and targets. Damage (937),
  draws (875) and known life paid (178) also agreed. The baseline lost 868
  ability pushes without text. All seven named manifests in these archives
  were the local player's. Anonymous opponent cases used synthetic tests.
- **Stack evidence.** Instrumented dispatch and status emission traced all
  1,584 confirmed resolutions to matching Arena completions by stack key.
  The stored closes and stream resolutions agreed one for one. There were
  1,580 separate starts. The final pass removed 146 redundant target rows
  from the intermediate build and retained 112 later submissions.
- **Automated checks.** Python CI selection passed 3,195 tests with two
  skips, one deselection and five passing subtests. After adding two more
  validator cases, the focused validator and offscreen menu run passed
  57 tests, overlapping the CI selection. Dashboard tests passed 2,314
  tests in 234 files. TypeScript, lint and production build passed with
  the usual bundle size advisory. Git whitespace checks passed.
- **Browser.** Checked validation progress, saved timeline card hover and
  Live Feed in Chrome at 1,366 and 620 px, with both dashboard themes.
  No page errors or horizontal overflow. External requests were blocked,
  so remote artwork availability was outside this check.
- **Live trial.** With both readers between games, restarted only Parser
  Validation. Both readers were online and both live endpoints responded.
  Validation reported detailed logging enabled and zero reader errors.
  SQLite quick checks passed and read-only database audits reported zero
  findings across 1,466 primary and 40 validation games. No repairs ran.
  All 40 prior comparisons remain in history. This build started at zero.

The December 29 simulation plan below replaces the proposed live trial.
Keep the installed macOS and Windows checks separate.

## December 28 follow-up

The next 11 completed games exposed two issues. Changes are in the
parser-integration working tree based on `cf07f0d`. No schema change or
historical rewrite.

- **Payment timing.** Of 50 cost labels, 44 followed the source's
  ResolutionStart. A forced sacrifice was also missing from the removal
  total. Keep the stack item pending through a choice, but close its payment
  window at resolution start. Check spell or activation and paying seat.
  Apply the same timing rule to returns. The replay still records each move.
- **Startup.** Validation joined eight seconds into a game and saved only
  13 of its 27 events. Inspect a bounded snapshot at launch and give the
  tracker and raw validation reader one starting offset. Require the submitted
  list and recent full initial state to recover an active opening through turn
  one. Protect later games, partial writes, earlier results and Bo3 submissions.
  An incomplete opening waits for the next start even if another turn-one
  packet arrives. Count identified skipped games as exclusions.

### December 28 verification

Tested the local integration changes at `cf07f0d` with candidate fingerprint
`0.8.1.dev79+531531aaa9ac`. All replays used private copies or read-only
inputs and disposable stores.

- The 11 games now have six cost labels. The forced sacrifice is a normal
  move and the removal total is two. The 156 checked board changes, 11
  block pairs, five scries and four sideboard submissions passed.
- Recreated the eight-second late launch and compared its 2,715 event rows
  and saved tables with the full session. No differences. Starting separately
  after each deal also matched the full run on events, opening hands and
  deck lists for all 11 games. An isolated launcher check with a fresh
  timestamp on a copied packet saved one game with 27 events, seven opening
  cards, 60 main and seven sideboard cards. Independent evidence was complete.
- Whole-file and incremental replays across 14 archives matched on 71 games
  and 18,255 event rows with zero archive checker errors. These runs do not
  count as live comparisons.
- The Python CI selection passed 3,247 tests and five subtests with two skips
  and one standard deselection. All 28 offscreen menu tests passed. No
  dashboard or overlay source changes in this follow-up.
- Neither active reader was restarted. The next validation launch picks up
  this fingerprint. The earlier trial and partial game remain unchanged.

### December 28 follow-up on sacrifices after a control change

The next seven Bo1 games on `531531aaa9ac` included two sacrifices of
opponent-owned permanents. In game 5 turn 11 the token disappeared, and
in game 6 turn 6 the new graveyard object already showed the owner as
controller. In both games the tracker assigned the sacrifice to the owner
and counted it as forced removal.

Use the same message's ObjectIdChanged pairs for casts, returns and sacrifice
departures. For a sacrifice, take the actor from the departing permanent and
retain its owner separately for replay. Apply the existing payment window to
the controller. Count a forced sacrifice against the controller and count
token sacrifices under the same seat. No card names or rules text are needed.

Verified the local parser-integration changes at `cf07f0d`, build
`0.8.1.dev79+d4fc08acd65a`, with disposable databases.

- Only the two affected events changed among the 1,820 compared event rows.
  Both are now player costs. Each opponent removal loss total fell from one
  to zero. Game 5 attributes the token sacrifice to the player. The replay
  stream retains the owner and controller separately in both seat orders.
- Whole-file and incremental runs matched across 15 archives, 78 games and
  20,075 event rows. The archive checker reported no errors.
- The 181 focused tests passed. The Python suite passed 3,265 tests and
  five subtests with two skips and one standard deselection. All 28 offscreen
  menu tests passed. No UI, schema or historical data changes.
- Live validation of this build starts on the next Parser Validation launch.
  The offline checks do not count toward the live trial.

### December 28 follow-up on concession and replay hand counts

The next 23 Bo1 games on `d4fc08acd65a` exposed two problems in both
readers. Reproduced each in a regression test before making changes.

- In game 7, Arena sent three draws and a resolution after the local concession
  and before the terminal result on turn 13. A nonempty hand started another
  game too early. Check the whole batch for turn evidence and keep hand-only
  updates with the pending concession. A confirmed later Bo3 game still starts.
- In game 10, a cast left an apparently empty hand after Arena summarized
  updates. For a game with summaries, replay now inserts an anonymous inferred
  arrival just before an unseen object explicitly leaves an empty hand. A
  default cast source is insufficient. The exact time and origin remain
  unknown. Preserve the cast, library count, draw statistics and stored rows.
- Parser Validation now keeps independent action checks alongside a structural
  replay error. The offline checker also compares visible draws directly with
  Arena, catching a missing draw even when both runs agree.

Replayed on the parser-integration working tree at `cf07f0d`, build
`0.8.1.dev79+ee6b30fdd158`. Only game 7 changed its captured event rows
in the latest batch. All 28 draws are present, with 16 additional event rows
including the final resolution. Game 10 retains all 14 cast instances and
the resolved targeted trigger. All 23 replay streams passed validation.

- Repeated whole-file and incremental replay after adding the direct draw
  check. All 16 archives passed, covering 101 games, 26,949 stored event
  rows, 1,153 turns, 1,477 action checks and eight sideboards. The paged
  Live Feed matched the stored timeline and details.
- The Python suite passed 3,271 tests and five subtests with two skips
  and one standard deselection. All 28 offscreen menu tests passed.
- No UI or schema changes. The updated reader also validated game 10 in
  the existing validation database read-only. The original game 7 history
  remains unchanged. The restored events were verified in scratch databases.
  The next Parser Validation launch starts live testing of this fingerprint.

## Local integration for 0.9

December 29, 2026. Tested a clean checkout of `release/0.9-rc` at `2b85bd6`
in MTGA-Tapps-rc09. It merges the local main source snapshot `54115df`
and parser-integration snapshot `37474f6`. Both are saved on local backup
branches. Local tool settings and scratch screenshots remain outside the merge.
The follow-up commit changes only these plan notes.

- All 16 archived sessions passed whole-file and incremental checks. The 101
  games covered 26,949 stored events, 1,153 turns, 1,477 action checks and
  eight sideboards. The paged feed matched the saved timeline and details.
  In the last batch game 7 retained all 28 draws and the final resolution.
  Game 10 retained 14 casts and the targeted trigger.
- On disposable copies, upgraded a v0.8.0 fixture and 1,479 main games and
  reopened 82 validation games at schema 56. SQLite integrity and tracker
  audits passed, checked history stayed unchanged and a new synthetic game
  saved and replayed on each. No new foreign key exceptions. Existing session
  references include silent event rows and one missing historical session on
  main affecting 3,644 console lines and four events. No live repair.
- Python passed 3,323 tests and five subtests, with two skips and the standard
  deselection. Offscreen desktop passed 38 and offline native decks passed 33.
  Dashboard passed 2,398 tests, typecheck, lint and production build. Overlay
  passed 192 frontend and 57 Rust tests and built successfully.
- Checked both themes and narrow and wide layouts with a local fixture.
  Live Feed and Game Detail agreed at all three detail levels. The Stream Kit
  overlay loaded and the replay export comparison matched 198 of 198 frames.
  The fast macOS development bundle passed executable and Deck Finder checks
  with seven providers. It is for local verification only.

## Post-merge simulation for 0.9

December 29, 2026. Local MTGA-Tapps main at `2d5e287` with the working
changes below. The [offline run](../PARSER_VALIDATION.md#offline-gameplay-checks)
replaces the earlier additional live-game requirement. Keep any new live
games as a separate source of evidence. No new mechanic handlers, UI
changes, database migrations or rewrites of historical games.

- Two real logs lost complete GRE messages when a Unity stack trace came
  after the JSON and the file was replaced before the next header.
  LineBuffer now releases that complete message at the poll boundary.
  Truncated JSON and invalid text on the same line stay buffered.
- The first archive sweep saved 100 of 101 games. Replacing the file
  during Game 1 removed room metadata before a Game 2 concession without
  an opening hand. Use the full new start's single addressed seat only
  when it agrees with the previous game of that same match, the game
  number is consecutive and no room evidence supplies or conflicts with
  that identity. Added missing, conflicting and ambiguous seat tests.
- Added a temporary reader, byte writer, read-only HTTP server, concurrent
  feed and overlay requests, and frozen scoreboard, timeline and replay
  checks. The synthetic regression restarts a disposable reader while the
  first draw is incomplete. Made the tests directory explicit in pytest
  so shared helpers import even when these tests run alone.
- The CI release job checks both distribution formats on each OS with a
  fictional game and isolated data. Private archives stay local. The
  Windows setup check installs the same candidate twice, which exercises
  in-place replacement without claiming an upgrade from a prior release.

### Simulation results

- The final run covered 16 private sessions with 101 distinct completed
  games in 93 matches. Final room metadata grouped them into 79 Standard
  Bo1 games, 15 Standard Bo3 games and seven Brawl games. No Limited
  sample. The Brawl room alone cannot distinguish ranked play.
- All 101 submitted main lists, eight sideboard comparisons and 1,477
  checks of observed changes passed. All 101 frozen feeds matched Game
  Detail and all 101 replay streams passed validation. The eleven-table
  comparison included 26,949 events and 1,153 turns. No differences,
  missing or duplicate games, or SQLite quick_check errors.
- The writer made 7,915 writes with 6,387 partial writes, 16 deliberate
  stalls and 13 in-game rotations. The other three sessions had no games.
  The background clients completed 4,193 feed and 4,193 overlay reads.
- Repeated the two original failing byte boundaries separately at the
  normal 250 ms tracker interval. Both previously had a complete message
  buffered at rotation. Both now drained it before replacement. All 631
  event rows matched and neither reader reported an incomplete read.
- 3,338 Python tests and five subtests passed, with one skip and the
  documented deselection. All 38 offscreen menu tests passed. A separate
  focused run without Arena card data passed 44 tests.
- Built a local ad-hoc signed Mac candidate using both parser changes.
  Extracted the DMG and updater ZIP and checked signatures, executable,
  UI, embedded overlay and Deck Finder commands with seven providers.
  The packaged-game driver passed against an isolated source reader.
  Gameplay inside the actual Mac and Windows packages remains unverified
  until the hosted workflow runs. No publication, live data changes or
  app restarts. No claim about new Arena versions or hardware stability.
