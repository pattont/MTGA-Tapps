# Dashboard performance review

Measured on macOS from source on December 19, 2026. The biggest improvements
were in Review and individual game timelines. On an ordinary history the
Overview and All Games already took about 120 ms and 49 ms to assemble.
The changes to those two readers matter most on large histories.

## Database reads

Median elapsed time in milliseconds for the Python readers, before and after
the changes. Each pair used the same SQLite snapshot. The first history had
1,424 games (seven runs). The second had 34,176 games (three runs).

| Read | 1,424 before | After | 34,176 before | After |
| --- | ---: | ---: | ---: | ---: |
| Review, all losses | 182 | 42 | 4,891 | 1,023 |
| Game Detail, newest game | 12.5 | 5.2 | 152 | 23 |
| Overview, all time | 120 | 120 | 1,860 | 1,349 |
| All Games, all time | 49 | 48 | 1,796 | 1,294 |

These timings bypass the HTTP response cache. They include query and Python
processing time. They exclude JSON encoding, network transfer, image loading
and browser rendering. Repeated reads can benefit from the OS file cache.
The scaled history repeats the original deck distribution, including 589
games per copy without stored draw quality. It leaves rank snapshots and
event rows at original volume. Use `--events` for replay storage testing.
The read-only audit reported no findings on either copy.

- **Missing decklists.** The batch reader sorts usable lists once per deck
  and binary-searches each game date. It takes the last list at or before
  that game, otherwise the first later list, preserving participant ID ties.
  A borrowed list can change after a merge or rename, so its draw quality
  still stays out of `game_derived`.
- **Review and reports.** Review reuses the listed games' draw flags. Only
  comparison games need another summary read. When the text and names are
  all ASCII and every first word is absent, the name scrubber skips compiling
  a separate expression for that game. Unicode and potential matches still
  use the full name rules.
- **Timeline.** Game Detail and Live Feed resolve names in brackets through
  the existing `idx_card_summary_name_nocase` index. Prefix ranges include
  older type suffixes and padded spellings. Exact cleaned names and first
  known types determine the links. A missing index or incomplete type data
  uses the original scan. No schema change, new index or migration is needed.
- **Renames.** A separate scaled copy with one rule on a frequent matched
  name took 1,353 ms for the Overview versus 1,349 ms without rules. This
  difference was small enough to leave the indexed lookup in place.

The independent payload check compared 158 responses on the original copy
and 77 on the scaled copy. All normalized JSON dumps matched byte for byte.
The scaled run included
a single-deck Coach report at 1,440 → 393 ms, a slowest sampled deck page
at 1,228 → 881 ms and a 30-day Overview at 54 → 52 ms. These are individual
samples. The default Review view covers 30 days and took 138 → 128 ms in
that run. The all-time improvements should not be extrapolated to short periods.

## Browser and refresh costs

The Overview now loads **47% less JavaScript**. Nine secondary pages load
when opened. The build groups the Overview's static dependencies and keeps
the dashboard stylesheet out of OBS. The table counts files named in each
production HTML entry, including module preloads. Sizes are minified bytes
before compression, excluding images, fonts and later route imports.

| Entry | JS before | JS after | JS + CSS files before | Files after |
| --- | ---: | ---: | ---: | ---: |
| Overview | 1,235,936 | 651,761 | 10 | 7 |
| Stream Kit | 260,902 | 268,811 | 4 | 12 |

The tradeoff for Stream Kit is about 8 KB and eight extra small files on a
cold load. The local server caches hashed assets for a year. Stream Kit and
the Overview both mounted in a production bundle smoke test using jsdom.
The final build also includes concurrent Settings work, so the byte change
covers the combined working tree.

A sequential loopback GET test on one persistent connection took about 2.6 ms
before and 1.7–1.9 ms after for the Overview's initial JavaScript and CSS
(medians of nine runs after one warm-up). The intermediate ungrouped build
made 29 requests and took 7–7.5 ms. These are local transfer measurements.
Browser rendering and first paint still need profiling in the installed app.
Replay and PDF rendering remain large on-demand downloads.

The visible Overview polls every 20 seconds. A successful response supplies
an ETag for the complete body, including the independently cached trend.
On both copies an unchanged refresh returned HTTP 304 with an empty body,
saving 625,582 and 1,424,306 bytes respectively with the 30-day trend.
The browser keeps the same snapshot object and updates the status line.
A new view starts fresh. The server still validates its cache, assembles
the body and hashes it. Scaled warm responses took about 40 ms both ways.

## Remaining work by priority

1. **Large all-time views.** All Games returned about 20.5 MiB on the scaled
   history. Measure browser memory, sorting and first paint with multiple
   tabs before moving pagination to the server. Search, match rollups,
   selection and reports currently depend on the complete result set.
   For the Overview, profile land readiness and missing-list reads before
   adding more per-game storage. Verify launch warm-up and game-end refresh
   under the actual desktop process priority on both platforms.
2. **Card search and page lookups.** Cold search built the scaled index in
   about 0.6 seconds. The Overview already warms it in the background.
   A repeat search took about 20 ms in a separate probe. Check contention
   while the first page loads and after a new game before adding another
   persistent index. Sampled card pages still took up to 0.54 seconds.
3. **Background and diagnostic work.** Repeated idle status, overlay and
   Live Scoreboard reads took under 1 ms in the local probe. Database Health
   took about 2.9 seconds on the scaled copy. Keep audits off the page-load
   path. Test active-game polling and a full-size event archive separately.

## Reproduce a comparison

Use a private scratch directory. These copies and JSON files contain real
names and notes. The builder reads the source in read-only mode with SQLite
online backup. The dump command clears earlier JSON files in its output
folder. Give each run a dedicated directory.

From the repository root, set `work` to a new private folder and `old` to
the baseline checkout's `src` directory. The example uses the source
database. Pass `--source` to the first command to select a different file.

```bash
venv/bin/python scripts/build_scaled_db.py --factor 1 --out "$work/base.db"
venv/bin/python scripts/build_scaled_db.py --source "$work/base.db" --factor 24 --out "$work/large.db"
venv/bin/python scripts/dashboard_payloads.py dump --db "$work/large.db" --sample 2 --src "$old" --out "$work/before"
venv/bin/python scripts/dashboard_payloads.py dump --db "$work/large.db" --sample 2 --out "$work/after"
venv/bin/python scripts/dashboard_payloads.py diff "$work/before" "$work/after"
```

Repeat with `base.db` in separate folders, omitting `--sample 2`. Verify
both dump commands succeeded and the comparison prints `0 differ`.
The script pins date filters to the newest game, clears the response
cache between requests and limits SQLite to 32,766 bound parameters on
Python 3.11+. Check `timings.json` for per-request elapsed time and bytes.
For the frontend, run `npm run build` from `ui/` and sum the JavaScript
files referenced by the entry script and module preload links in
`dist/index.html`. See the [frontend guide](../ui/README.md).
