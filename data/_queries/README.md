# MTGA Tracker Queries

From the repository root, open a current tracker database read-only.
This example uses the source database. Substitute the path from Settings
for an installed app. The queries cover stored games across all dates
and do not apply dashboard filters.

```sh
sqlite3 -readonly data/mtga_tracker.sqlite3 < data/_queries/GamesPerDeck.sql
```

Useful starting points:

- `GamesPerDeck.sql`: deck-level win/loss summary.
- `WinRateByDeck.sql`: deck-level win rate with average game length.
- `WinRateByFormat.sql`: win rate grouped by raw persisted format and queue.
- `WinRateByDeckPlayDraw.sql`: deck-level win/loss/draw split by whether you went first.
- `OnPlayVsOnDrawWinRate.sql`: overall win rate on the play vs. on the draw.
- `PlayDrawPercentage.sql`: total games plus percentage on the play vs. on the draw.
- `RecentGames.sql`: latest games with game ID, deck, outcome, duration, mulligans, and life totals.
- `SessionPlayTime.sql`: tracker sessions using active game play time, not idle process uptime.
- `OpeningHandCardStats.sql`: opening-hand card frequency and win rate by deck.
- `OpeningHandCardFrequency.sql`: opening-hand card frequency including duplicate copies seen.
- `DrawQualityRecent.sql`: recent games with opening hand plus known visible draws and observed land rate.
- `DrawnCardFrequency.sql`: visible player draws by card, populated for games after drawn-card capture was added.
- `CardSeenInOpeningAndDraws.sql`: target-card appearances across opening hands and known draws.
- `CardPerformancePlayed.sql`: cards played and associated game outcomes.
- `CardPlayedFrequency.sql`: played-card frequency and win rate when played.
- `MulliganStatsByDeck.sql`: win rate grouped by deck and mulligan count.
- `MulliganWinRate.sql`: overall win rate by mulligan count.
- `DeckCombatDamageStats.sql`: damage totals and averages with the reliable game count per deck. Life and card stats use all games.
- `DeckWinRateByWeek.sql`: weekly win-rate trend per deck.
- `OpponentDecksFaced.sql`: shown opponent deck names including corrections and rename rules, with your record against each.
- `GameTimeline.sql`: printed events for one game. Replace `PASTE_GAME_ID_HERE` with a `game_id` from `RecentGames.sql`.
- `UnknownDeckGames.sql`: games still missing a deck name, useful for backfill/debugging.
- `DbConsistencyFindings.sql`: quick SQL-only view of suspicious DB rows.
