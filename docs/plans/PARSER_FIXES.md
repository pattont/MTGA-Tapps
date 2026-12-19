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

Record changes, additional findings and validation results here as work progresses.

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
