# Play with both parsers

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
**Unknown stack outcomes** also checks silent replay rows. An uncertain exit
in the new capture needs review even if both trackers agree. A confirmed
fizzle does not count as unknown.
Replay checks compare public face and type changes, including observed
power and toughness, and battlefield-to-hand moves against Arena by turn.
A replay stream error or a possible duplicate left in exile needs review.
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

The checker starts at the end of the log. It cannot validate games played
while it was stopped. For a complete archived session, use
`python scripts/check_gameplay_capture.py "<archived Player.log>"`.

The archive checker reports `incomplete_tail` when the file ends during a
game without terminal evidence. It excludes only that open game. A missing
earlier game or a game with a recorded ending still counts as
`error_missing` and makes the check fail. An incomplete tail does not
count toward completed games or the live comparison target.
