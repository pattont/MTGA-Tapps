# Deck and history features

Branch `features/deck-and-history`. These six independent slices can ship separately.
The numbers follow the original feature list. Personal Meta is undecided. Linux
validation and Drafts remain separate projects.

## First versions on this branch

| Feature | Available now | Next work |
| --- | --- | --- |
| 2 | Deck Finder deducts owned cards from a local scan and shows costs against recorded wildcard balances. | Flag old balances, add filters and combined costs. |
| 4 | Bookmarkable searches combine player, deck or commander text with result, seat, turn range, mulligans and draw status. | Card and opener queries, review reasons, named searches and a Review shortcut. |
| 5 | Use Deck Experiments below the version table in Decklist Changes to compare two versions, see net card changes and save a question in this browser. | Persist experiments with backups and split outcomes by mana, mulligans and opponent mix. |
| 6 | Actual Arena season data was available. Constructed Ranked exports a PNG of the match record, best streak and rank progression. | Deck and comeback highlights. No calendar fallback needed for recorded seasons. |
| 7 | Calculate source odds on the play and draw, including two fewer or more sources. | Detect sources and suggest targets from costs. |
| 9 | Daily or weekly desktop backups, archive verification, retention and Settings status. | Notifications and recovery exercises on both installed platforms. |

## Other ideas for later

Personal Meta (#1) remains undecided. The other unstarted ideas from the
same discussion are a Mulligan Trainer (#3) with real or generated hands,
Replay Practice (#8) using bookmarks with hindsight off, and an Economy
Tracker (#10) pending a log coverage check. Smaller candidates include
Bo3 opponent memory and public-card reconstruction, post-game overlay
actions, pinned decks, automatic replay highlights, sideboard plan adherence,
personal records and offline card images. None is part of this branch.

## 2. Deck crafting calculator

Deck Finder shows the wildcard cost and balance by rarity in a compact
row. Expand it to scan the Arena collection or inspect missing cards and
both dates. Deduct owned copies across printings and piles. Include the
commander and sideboard and count a companion once. Until the first
scan, show the full list cost without claiming shortages. Scans require
a click and never craft cards. Check reprints, basic lands, double faces,
unknowns, missing or zero balances and failed refreshes.
Next add affordability filters for lists already loaded, Deck Manager support
and a combined shopping list using maximum copies across decks.

## 4. Advanced game search

Extend All Games with composable filters on known game facts. Preserve the
existing filters, match grouping and report selection. Check unknown values,
inclusive boundaries, resets and searches that only match one game of a match.
Next add card and opener queries, review reasons, saved searches and a Review
shortcut. Use bounded set-based reads for history and verify on a scaled copy.

## 5. Deck experiments

Compare two registered versions on the deck page. Show the cards changed,
sample sizes, records and percentage point differences. Keep sideboarding
inside the registered version. Start with descriptive comparisons. Follow with
named hypotheses, mana and mulligan rates and a comparison of opponents faced.
Check non-adjacent versions, reversions, draws and small samples.

## 6. Season recap

Give players a local recap with a shareable picture, a period, record, deck
highlights and streaks. Exclude player names. Start with a clearly labelled
calendar month where actual Arena season boundaries are unavailable. Test
local midnight, draws, ties, empty months and long deck names. Follow with
rank changes from actual season snapshots, comeback highlights and more cards.

## 7. Mana base analyzer

Start with the deck page and a what-if calculator for a chosen number of mana
sources and a target turn, on the play or draw. Show assumptions and exact
probabilities. Test guaranteed, impossible and small known cases. Follow with
printed cost targets and source detection, then conditional lands, tapped lands,
modal cards and mana creatures. Keep source odds distinct from castability.

## 9. Automatic backups

Opt in from Settings with an existing backup destination, daily or weekly
scheduling, bounded retention and visible success or failure. Use online SQLite
snapshots of the launcher's selected database, exclude keys, verify before
pruning, and preserve manual and safety backups. Avoid live games and restores.
Test missed runs, errors, retries, retention isolation and disabled settings.
Follow with notifications and a restore drill on disposable data.

## Delivery checks

Keep each first slice usable independently. Document shipped behavior in the
README, changelog and agent guide. Run the Python suite, Vitest, TypeScript,
lint and production build. Keep generated assets out of commits. Test with
fixtures and isolated databases without touching Arena or the running tracker.
