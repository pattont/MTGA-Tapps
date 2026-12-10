# 17Lands: a possible collaboration

Status: notes only, written 2026-12-10. Nothing is built, nothing is decided, and nobody
at 17Lands has been contacted. Everything under "Not verified" needs checking before it
is relied on.

## The idea

Tapps Tracker has no draft features yet ([Drafts](DRAFTS.md) is planned, nothing built).
17Lands is the limited community's shared data site. The idea is to propose a
collaboration in both directions:

- **Push:** a player who turns it on has their draft picks and limited games sent to
  17Lands from Tapps Tracker, so they need no second program.
- **Pull:** Tapps Tracker shows 17Lands numbers (card win rates, pick order, colour-pair
  win rates) beside the player's own drafts.

It must be optional and off until the player turns it on.

## What was checked (2026-12-10, from their public pages)

- **They do have a Mac client.** It is a command-line program, not an app with a window:
  `brew install rconroy293/seventeenlands/seventeenlands`
  ([getting started](https://www.17lands.com/getting_started)). It is also on PyPI as
  `seventeenlands`, run from a terminal. Windows has an installer
  (`clickonce/setup.exe`). So the gap on the Mac is a real app, not the absence of a
  client.
- **Their client is public:** [rconroy293/mtga-log-client](https://github.com/rconroy293/mtga-log-client),
  described as a "simple client for passing relevant events from MTG Arena logs to the
  17Lands REST endpoint". The upload format can be read from it.
- **Their [usage guidelines](https://www.17lands.com/usage_guidelines)** cover the curated
  numbers on the site (Card Data, Deck Color Data):
  - Citation is required and must be visible "at the top level, not hidden in a footnote
    or mouse-over", with a link to the page the data comes from, and must not imply that
    17Lands endorses the product. The name is written "17Lands".
  - "Unless you've gotten explicit permission otherwise, we discourage automated scraping
    of our API", and they give no guarantee any part of the API stays the same.
  - They reserve the right to ask anyone to stop using their data.
- **[Public datasets](https://www.17lands.com/public_datasets)** are outside those
  guidelines and "typically released under a CC BY 4.0 license": draft data, game data
  and replay data per set and format as `.csv.gz` on `data.17landscapes.com`, plus card
  and ability lists. Planned schedule: game data 3 weeks into a set, replay data 6 weeks
  in. So they lag a new set by weeks, which is when draft numbers matter most.
- **Uploading means accepting their privacy policy:** "By uploading your MTG Arena data
  to 17Lands, you agree that your data will be used according to our privacy policy"
  ([privacy](https://www.17lands.com/privacy), [terms](https://www.17lands.com/terms_of_service)).
- They are supported through Patreon.

## What Tapps Tracker already takes from 17Lands

`src/mtga_tracker/card_database.py` downloads their public card list at startup
(`_17LANDS_CSV_URL`, `https://17lands-public.s3.amazonaws.com/analysis_data/cards/cards.csv`,
about 1.5 MB, kept as `data/17LandsCards.csv`) and uses it to name Arena card ids the
other sources miss. Their datasets page now links the card list at
`https://data.17landscapes.com/analysis_data/cards/cards.csv`; whether the old address
still serves a current file should be checked.

## Not verified

- Whether 17Lands accepts uploads from a program other than their own client, and on
  what terms. This is the main question for them.
- How their client identifies a player (from memory: a per-account client token the
  player copies from their 17Lands account page; not checked).
- The licence of `mtga-log-client`, and so whether its code may be reused or only read.
- Which exact log events they upload, and whether Tapps Tracker would have to send raw
  log entries or could send what it has already parsed.
- Whether they would allow reading live card ratings (the numbers behind Card Data) for
  an in-app view, how often, and with what caching.
- Whether any tracker has such an arrangement with them today.

## What it would mean for Tapps Tracker

- **It would be the first time a player's game data leaves their computer.** Today the
  tracker sends nothing about games anywhere. This needs its own switch, off by default,
  a plain statement of what is sent and to whom, and a link to 17Lands' privacy policy.
- **Names:** 17Lands accounts are tied to the player by their token, so the player's own
  identity is the point of the upload. What happens to opponents' names in uploaded
  games needs reading in their client and privacy policy.
- **Drafts come first.** Push and pull both need the draft capture in
  [DRAFTS.md](DRAFTS.md), which is blocked on real draft logs (the development Mac has
  none).
- **Without their yes**, the public datasets alone (CC BY 4.0, with credit) could still
  feed card numbers for sets a few weeks old. No upload and no live numbers.

## What to offer them

- A Mac app with a window for players who will not use a terminal, sending them the same
  data their client sends, under the player's own 17Lands account.
- Visible credit and links wherever their numbers appear.
- Their rules on request rate, caching and wording, followed as they set them.

## Next steps

1. Read `mtga-log-client`: its licence, the events it sends, how it signs in, and what it
   does with opponent names.
2. Read their privacy policy and terms for third-party clients.
3. Decide what Tapps Tracker would ask for (upload only, numbers only, or both).
4. The maintainer writes to them. Nothing is sent to 17Lands from any build before they
   agree.
