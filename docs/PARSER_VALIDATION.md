# Validate gameplay capture

## Offline gameplay checks

From the repository root, use a folder of complete, stable Arena `.log`
files for saved modes. Keep the files on this machine and outside git.
The 0.9 check uses the existing 16-session archive. It needs no Arena
session or tracker restart.

macOS

```bash
python3 scripts/heavy.py --loopback -- venv/bin/python -m scripts.simulate_gameplay .claude/log-watch/archive --min-games 101 --min-sideboards 8
```

Windows

```powershell
venv\Scripts\python -m scripts.simulate_gameplay "<archive-folder>" --min-games 101 --min-sideboards 8
```

Each session gets a temporary Player.log, database, settings and diagnostic
file. The writer splits bytes, pauses during an incomplete write and replaces
the file once when it finds a suitable in-game update after a turn begins.
It adds Unity diagnostic lines immediately before replacement. The production
reader acknowledges each batch. A loopback client polls Live Feed and overlay
while the game runs. At each save the check compares the frozen feed and
details to Game Detail, validates the replay and checks for missing games.
It also checks independent Arena evidence, compares eleven tables with
whole-file ingestion and runs SQLite quick_check.

Require exit code zero. Review the final counts and any incomplete archive
tail. Missing coverage, repeated match/game pairs across archives and
mismatches fail the command. To investigate a
failure, pass a single log in place of the folder and omit the minimums.
Use `--normal-poll` for the usual tracker cadence or `--no-rotation` to
isolate replacement failures. The default accelerates polling. The Python
suite also restarts a disposable reader midway through a turn-one write.
No simulation counts toward the live comparison history. It cannot check
future Arena log changes, the desktop experience or machine stability.

## Play with both parsers

This development tool runs alongside the usual Tapps Tracker. Play once in
Arena. Your usual tracker handles your overlay, history and reviews. A second
reader follows the same Player.log and saves a separate test history.

## Start before joining a queue

1. Start your normal tracker and Arena. Leave them running.
2. In the parser-integration checkout, double-click **Parser Validation.command**
   on macOS or **Parser Validation.cmd** on Windows. Leave the test terminal open.
3. The [comparison page](http://127.0.0.1:8766/validation) opens. Check that
   **Current** and **New** both say **Online**. Start a fresh match.
4. Play as usual. You can leave the browser in the background. To watch both,
   open **Current live feed** and **New live feed** side by side. The new
   dashboard has a teal sidebar edge and says **Test parser** when expanded.
   The in-game overlay belongs to the normal tracker throughout.
5. After each game, allow about 15 seconds for both saves. In a best-of-three
   match, Arena may confirm the result only after the last game.
6. To finish, press **Ctrl+C in the test terminal** after the report appears.
   Closing the browser tab alone leaves capture running. Reopen the launcher
   to continue another day. The normal tracker runs independently.

## Read a report

Select a game on the left. **Differences** compares changed metrics, **Action
changes** lines up individual actions by turn and **All checks** includes
the metrics that agree. Open the two timelines or the new replay to check
the underlying game. A dash in Arena means the independent reader has no
answer. It checks confirmed seat and result from the final room, turns,
submitted main deck IDs and quantities, attacks, blocks, scries, casts,
lands and draws. For sideboarding it checks the outgoing main deck and
sideboard when available. Opening hand identities, draw order and other
stats are checked between the two databases. The action comparison uses
visible rows, disregards elapsed prefixes and keeps repeated plays in order.
**Unknown stack outcomes** counts uncertain departures across visible and silent
rows. An unknown outcome alone adds no failure. A conflicting observed action
still needs review. The reader compares confirmed casts by turn, controller,
stack instance and public card ID when available. A proposed cast at concession
can appear in replay without adding a play.
Replay checks compare public face and type changes, observed power and
toughness, battlefield-to-hand moves and changes of controller against
Arena by turn. They also compare counts of resolved targeted triggers.
The raw reader checks for a stack ability, targets and completion without
an activation. It retains no target names. These counts alone cannot
verify each target or the exact order of responses.
A structural replay error is reported alongside any action checks the
reader can still perform. The offline archive check compares visible draws
with Arena's explicit draw transfers, even if both parser runs agree.
An attack from the wrong side of the board, a resolution added by the
game ending, a stream error or a possible duplicate left in exile needs
review. Items still on the stack at concession can legitimately stay open.
An unconfirmed cast attempt is cancelled if Arena reassigns its stack ID
to a different card. A trigger that Arena drops from the pending zone before
it reaches the stack does not count as an unknown exit. The checker accepts
an empty feed and no opening hand when Arena goes directly from a full
start with both hands empty to a concession and the only saved event is
the game ending. It still checks the deck and result.

A cast request by itself never counts. If Arena summarizes a message, the
checker also looks for a matching completed resolution from the stack
without a recorded cast or copy. A match covers only what was checked.
Some Arena records are summarized.

- **Match** means the checked facts agree.
- **Improved** means a metric agrees with Arena where the original did not,
  or combat attribution was corrected. **Expected** includes changes such
  as newly recorded combat totals. The Improvements filter includes both.
- **Needs review** includes unexplained changes, gaps in raw evidence,
  missing records, duplicate games and suspect capture quality. Examine the
  actions, especially missing ones. A changed line can be a correction.
- **Possible regression** flags a missing candidate game, loss of key data
  or a change away from an observed Arena value. Investigate before merging.
- **Waiting** allows a late save. **Excluded** identifies known skipped modes
  and partial captures. The test reads the current saved-mode switches at
  launch. Restart only the test if those switches change.

Test bookmarks belong to the new database. Keep real notes, edits and
bookmarks in the normal app. The test server enables the Live Feed, game,
replay and validation views. Other dashboard features are limited. It starts
no native Arena integration, overlay, updater, AI or review prompt.

## Data and setup

A fresh source checkout needs Python dependencies and a built dashboard
(`cd ui`, `npm ci`, `npm run build`). The launchers also recognize the venv
in a sibling MTGA-Tapps checkout. For other layouts, use the appropriate
Python interpreter in this checkout.

```sh
python scripts/parser_shadow.py --open
python scripts/parser_shadow.py --primary "<current tracker database>" --primary-port 8765 --port 8766 --open
```

If detection fails, use the Log DB path shown in the normal tracker's
Settings. Use `--settings` for a custom settings path and `--log-path` for
a custom Arena log. The reader defaults to the active tracker's log path
when available. Use `--output` with a new directory for another comparison.
The launcher refuses to reuse a test directory for another primary database.

The normal database opens in SQLite read-only mode. The private, gitignored
`.parser-shadow/` directory contains the candidate database, diagnostics,
isolated preferences, game references and independent counts in `games.json`,
and the latest differences and test database audit codes in
`comparisons.json`. No browser tab needs to be open for these files to update.
Treat them as private game history. The normal database is never repaired
or migrated by this command. Nothing is merged back automatically. The
candidate uses the tracker's usual local data retention and the validation
reports stay until you remove the test directory.

Both readers in Parser Validation normally start at the end of the log.
During mulligans or turn one they can recover the current game when its
full opening state is at most five minutes old and the last 2 MiB include
its submitted list. They can also pick up a fresh list just before the deal.
If the opening cannot be verified, the candidate waits for the next game.
An identified skipped game is marked **Joined mid-game** and stays outside
the trial count. Completed games are never imported at launch.

For a complete archived session, use
`python scripts/check_gameplay_capture.py "<archived Player.log>"`.

The archive checker reports `incomplete_tail` when the file ends during a
game without terminal evidence. It excludes only that open game. A missing
earlier game or a game with a recorded ending still counts as
`error_missing` and makes the check fail. An incomplete tail does not
count toward completed games or the live comparison target.

## Trial progress

The validation page reports this build separately. The version includes a
fingerprint of the Python tracker and comparison sources so two local edits
on the same day start separate trials. Restart Parser Validation between
games to load edits. Existing reports keep their original build labels.

Each Arena match and game number counts once. Both saves and independent
result, local seat, turn count and deck evidence are required. Waiting and
excluded games stay outside the count. A missing save, duplicate, incomplete
evidence, review or possible regression breaks the clear streak. A shared
discrepancy means both readers stored the same answer and Arena disagreed.
Check raw evidence before calling any difference a defect.

The local `.parser-shadow/comparisons.json` includes the active build,
reader errors, database findings and grouped `builds` with counts, format
and best-of coverage, checked sideboards, exclusion reasons and repeated
review categories. Zeroes can be absent. Never publish these files.
The streak measures comparison results only. Check reader health, database
integrity, format coverage and both installed platforms separately using
the [stabilization checklist](plans/PARSER_STABILIZATION.md).
