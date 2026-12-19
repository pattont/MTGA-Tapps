# Deck and history follow-ups

The [README](../../README.md) covers the current features. Linux support
and Drafts have their own plans.

| Feature | Available now | Next work |
| --- | --- | --- |
| 1 | [Matchups → Personal Meta](../../README.md#personal-meta) compares field share and win rates across equal periods and lets players name unidentified matches. | Check the filters and comparisons against more play histories. |
| 2 | Deck Finder deducts owned cards from a local scan and shows costs against recorded wildcard balances. | Flag old balances, add filters and combined costs. |
| 4 | Bookmarkable searches combine player, deck or commander text with result, seat, turn range, mulligans and draw status. | Card and opener queries, review reasons, named searches and a Review shortcut. |
| 5 | Use Compare Versions in Decklist Changes to see net card changes and compare records. | Split outcomes by mana, mulligans and opponent mix. |
| 7 | Calculate source odds on the play and draw, including two fewer or more sources. | Detect sources and suggest targets from costs. |
| 9 | Daily or weekly desktop backups, archive verification, retention and Settings status. | Notifications and recovery exercises on both installed platforms. |

The [post-game review prompt](../REVIEW.md#post-game-review) is implemented separately
in the desktop app and works with the overlay off.

## Other ideas for later

Other unstarted ideas include a Mulligan Trainer (#3) with real or generated hands,
Replay Practice (#8) using bookmarks with hindsight off, and an Economy
Tracker (#10) pending a log coverage check. Smaller candidates include
pinned decks, automatic replay highlights, sideboard plan adherence,
personal records and offline card images.

## Implementation notes

- For combined crafting costs, use the highest copy count across the chosen
  decks. Count a companion once and deduct owned copies across printings.
  Never start a collection scan when browsing.
- For card and opening hand searches, read game IDs in bounded batches.
  Verify the same filters apply to the report and the grouped match list.
- For comparisons, count post-board games with their registered version.
  Test non-adjacent baselines, reversions, draws and small samples.
- Source detection needs to account for conditional, tapped and modal lands
  and mana creatures. Keep source odds distinct from castability.
- Test scheduled backup recovery on disposable data, including missed runs,
  retries and retention in a directory with manual and safety backups.
