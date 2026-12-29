# Daily play and draw percentages

**Deferred until after 0.9.** Make it easy to answer “How often did I go
second today?” while keeping win rates easy to read.

## Where it goes

- **Overview → Days** keeps the existing Play / Draw column. Show
  **3 (25%) / 9 (75%)** in teal and purple, with the count and percentage
  together on each side. Keep sorting by the unrounded draw share. Let
  the two sides stack on narrow screens. Include the side names and
  percentages in the accessible text and tooltip.
- **Live Scoreboard → Today** uses the existing two tiles in the expanded
  view. Give each percentage a label. Leave the folded view compact.

  | On the play | On the draw |
  | --- | --- |
  | **2–1** · 66.7% win rate | **4–5** · 44.4% win rate |
  | 3 of 12 starts (25%) | 9 of 12 starts (75%) |

- **Overlay** stays unchanged in the first pass. The Full footer already
  puts a win rate above each record. If players want the split during
  play, mock up a single line under the Full footer, “Starts · Play 25% ·
  Draw 75%”. Check it at the smallest panel width with rank, deck and
  flood meter visible. Skip it if it costs a visible card row or makes
  the two rates hard to distinguish. Leave One line, rails, bars and
  Stream Kit alone.

## Counting and implementation

1. Reuse the Overview Play / Draw table’s **% of Games** rule in
   `ui/src/playDrawShare.ts`. Divide each count by play plus draw.
   Count each game of a best-of-three separately. A tied result still
   counts when the starting order is known. Keep win rates based on
   wins and losses only. This measures actual starts, including games
   after sideboarding.
2. Use `on_play` and `on_draw` in `App.tsx`’s `DayPlayDraw` with the
   existing Overview filters. Show up to one decimal place. Show 0% and
   100% for a one-sided day and a dash when no starting order is known.
   When some starts are missing, explain the denominator with “Starting
   order known for 12 of 13 games.”
3. For Live, extend the existing grouped read in `live_api._play_draw_split`
   to count tied results by side for `_today_record`. Return optional
   `today.on_play` and `today.on_draw` totals alongside the unchanged
   win/loss objects. Preserve the overlay response. No migration or new
   request is needed. Use the full local calendar day by game start time.
   The recent games list stops at 40 and can include yesterday’s last game.
4. Pass those counts through `api.ts` and `liveToday.ts` to `LiveTodayPanel.tsx`.
   Hide the new line on older servers without counts. Keep the share visible
   for a side with only tied games and show a dash for its win rate.

## Checks for implementation

Test a lopsided day, one side only, unknown starts, tied results, a Bo3,
more than 40 games and local midnight. Compare unfiltered Days with Today
for the same finished games. Check that filtering Days leaves Today alone.
Verify sorting, both Today expansion states and legibility at desktop and
narrow widths in both themes. Follow the Python and dashboard checks in
[AGENTS.md](../../AGENTS.md#commands).
