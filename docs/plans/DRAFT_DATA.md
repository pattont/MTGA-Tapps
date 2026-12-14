# Draft data in and out (17Lands)

Status: planned, nothing built, nothing agreed with 17Lands. This plan sits beside
[Drafts](DRAFTS.md) and is the "card ratings from public data" follow-up that plan leaves
out. It has two halves that do not depend on each other:

- **In:** show how good each card is, from 17Lands' numbers, on the Drafts page.
- **Out:** let a player who wants to send their limited games to 17Lands do it from Tapps
  Tracker with one switch, in place of running a second program.

## Why

A list of the cards you picked says what happened. A rating beside each card says whether
the pick was a good one, which is the question a drafter opens the page with. 17Lands is
where those numbers come from: every limited player already reads them, and nobody else
has the games to compute them. Sending data back is how the numbers stay good, and it
gives us something to offer 17Lands when the maintainer writes to them.

## What was found (2026-12-10)

Read from 17Lands' own pages and their uploader's public source on this date. Their rules
can change; read them again before each stage that depends on them.

**Their rules for using their numbers** (`17lands.com/usage_guidelines`):

- They want the numbers used. A tool built on them must say so where it starts, with a
  link to the page the data comes from, "clearly visible at the top level, not hidden in a
  footnote or mouse-over", and must not suggest they endorse the tool. The name is written
  "17Lands".
- **Embargo:** a tool that shows their site's data another way must not show a new set's
  numbers until the 12th day after it reaches Arena (7 days for short sets such as a cube).
- **Scraping:** reading their site's API by program is discouraged "unless you've gotten
  explicit permission", it is rate limited, and it may change without notice.
- They ask tools to use the **public data sets** instead. Those are outside the rules
  above and are released under CC BY 4.0 (credit required): draft data two weeks into a
  set, game data three weeks in, replay data six weeks in.
- They may ask anyone to stop for any reason.

**Their public data sets** (`17lands.com/public_datasets`): one gzip CSV per set and
format (Premier Draft, Traditional Draft, Pick-Two, Sealed, Traditional Sealed), each row
of the table with a Last Updated date. The files are large (not measured here; expect
hundreds of megabytes each), so no player's computer should download one.

**Their uploader** (`github.com/rconroy293/mtga-log-client`, on PyPI as `seventeenlands`,
version 0.1.44, GPL v3):

- One Python class, `Follower(token, host)`, that tails `Player.log`, reads
  `Player-prev.log` once at start to catch up, and posts to `api.17lands.com` with the
  player's 17Lands token. It needs `requests` and `python-dateutil`, both already in our
  dependencies.
- It asks the server whether its version is still accepted
  (`api/client/client_version_validation`), so 17Lands decides which clients may upload.
- **What it sends**, which decides what our switch must tell the player: events joined
  and ended, every draft pack and pick, deck submissions, and for each game the opening
  hand, mulligans, cards drawn, the opponent's cards seen, the full event history of the
  game, **both players' screen names**, and rank; and also the player's **collection,
  inventory and progress**. It reads every event, not only limited ones.
- Our code is AGPL-3.0-or-later. GPL v3 code may be combined into an AGPL v3 program
  (section 13 of both licences); the uploader's files stay GPL v3 and keep their notices.
  Confirm this reading before shipping.

**Their terms** (`17lands.com/terms_of_service`, 12 September 2024) cover use "via a web
browser, any of the 17Lands MTGA tracker client applications, or any other means of
access". Nothing forbids another program from uploading for a player, and nothing invites
it. Ask first.

**A second source for the Drafts plan's line shapes.** The uploader is maintained against
live Arena logs, and it reads the same draft lines the Drafts plan lists as unverified. It
confirms them and adds one the Drafts plan did not have (now in that plan's table):
`LogBusinessEvents` with `PickGrpId`, a player-draft line that carries the pack and the
pick together (`CardsInPack`, `PackNumber`, `PickNumber`, `DraftId`, `EventId`,
`AutoPick`, `TimeRemainingOnPick`).

## What only the maintainer can do

Write to 17Lands before the Out half is built, and before any read of their site's API.
Their guidelines name their Discord server for questions; their terms give
`support@17lands.com`. What to ask:

1. May Tapps Tracker include their uploader, off until the player turns it on and enters
   their own 17Lands token? Do they want it to name itself differently from their own
   client, so they can tell the uploads apart or turn ours off?
2. If a player runs their client and ours at once, does the server drop the second copy?
3. May one machine of ours (the maintainer's builder, never each player's app) read their
   card ratings once a day, with their credit and their embargo kept? This is what covers a
   set's first two to three weeks, before the public files exist.
4. The exact credit line and link they want shown.
5. Would they list Tapps Tracker as a way to upload, and may we say "works with 17Lands"?

What we can offer: more players uploading (a signed Mac and Windows app with the switch
built in), their name and link on the page every drafter opens, and their embargo kept
without being asked.

**Nothing in the Out half ships without a yes to question 1.** The In half from the
public data sets needs no permission, only the credit.

## Decisions

1. **In comes from a small file we build, not from each player's app.** The maintainer's
   Mac Studio already builds and publishes the deck-names file every day
   (`scripts/deck_names_job.py`). A second builder reads the public data sets, works out
   each card's numbers per set and format, and publishes one small `draft_ratings.json`
   the same way. The app downloads that file, at most daily, from one address. No player's
   app ever contacts 17Lands for ratings.
2. **We compute the numbers ourselves from the public files** and say so: "Card ratings
   worked out from 17Lands public data", with the link. They are our arithmetic on their
   data, so a number may differ slightly from their site's; the page never claims to be
   their site.
3. **A new set has no ratings for about two weeks** unless 17Lands says yes to question 3.
   The page says "Ratings for this set arrive about two weeks after release" and shows the
   draft without them. With their yes, the builder reads their ratings for a new set from
   day 12 (their embargo) until the public files exist.
4. **Ratings are as of the file's date, not the day of the draft.** The page says the
   date. An old draft is judged by what is known now, and says so.
5. **Out is their uploader, run by us, unchanged.** It runs as a child process of the
   tracker (a `--seventeenlands` mode of the one executable, as Deck Finder and the
   collection scan are modes), at a pinned version. Their format, their version check and
   their catch-up from `Player-prev.log` come with it, and they keep control of what a
   client may send. We do not write our own uploader from our tables: it would drift from
   their format and they would have no reason to trust it.
6. **Out is off until the player turns it on**, and the switch says plainly what leaves
   the computer, because this is the first thing in the app that sends gameplay anywhere:
   games, both players' screen names, collection and inventory, to 17Lands under their
   privacy policy. No token, nothing runs. Restore defaults turns it off and keeps the
   token.
7. **The uploader can never cost a game.** It is a separate process reading the log on its
   own; the tracker does not wait for it, and a crash or a refused version is one status
   line in Settings.
8. **In does not wait for Out, and Out does not wait for the Drafts page.** The uploader
   needs none of our draft tables.

## In: the ratings file

**Builder** (`scripts/build_draft_ratings.py`, with pure logic in
`scripts/draft_ratings_builder.py`; run by the Studio's daily job after the deck-names
build; never run by the app, a tracker or CI; never packaged):

- Reads the public data sets table, and downloads a set and format's files only when its
  Last Updated date is newer than the one the published file was built from. Streams each
  gzip CSV row by row; never holds a file in memory.
- Per set and format, per card (by Arena id and name): games with the card in the opening
  hand or drawn and the win rate of those games (the number drafters call GIH WR), the
  same for the opening hand alone, the average pick the card was last seen at, the average
  pick it was taken at, and how many games stand behind each number. Per colour pair: games
  and win rate. The exact column names come from the files' own header rows; write them
  into the reference doc when first read.
- A number with too few games behind it is left out, not guessed (the cut-off is picked
  from the data and written down).
- Checks before publishing, as the deck-names builder has: a set whose numbers fall
  outside sane bounds or lose most of their cards is held back and the last good copy
  kept; the app's own strict reader must accept the text.
- Publishes to a public repository (the deck-names one or a sibling), with a `SOURCES.txt`
  carrying the CC BY 4.0 credit and each file's Last Updated date.

**App** (`draft_ratings_file.py`, the shape of `deck_names_file.py`):

- One address, at most daily, ETag, sending nothing but the request; a new file is parsed
  before it replaces the old; a missing, old or malformed file means no ratings, never an
  error. Off with `MTGA_TRACKER_DISABLE_UPDATES=1`.
- **It downloads nothing until the database holds a limited run.** A player who never
  drafts never fetches it.
- A switch in Settings → Features ("Draft ratings"), on by default, stops the download and
  hides the ratings.
- `GET /api/draft` adds `ratings` (per card in the run: the numbers and their game counts),
  `ratings_as_of`, `ratings_source` and `ratings_missing` (why there are none: set too new,
  set not covered, switched off). Without a file the payload is what it was.

**On the page** (a mock first, as every Drafts page stage):

- Each card in a pack shows its win rate, and the pack can be ordered by it.
- The pick strip marks the picks where the card taken was not among the pack's best by the
  numbers, so the player can jump to the picks worth a second look. Gold stays "what you
  picked"; the rating gets its own quiet mark, never a second gold.
- The run's summary line: how many picks matched the top-rated card, and the pool's
  average rating.
- The wheel stage uses "last seen at" to say which cards were likely to come back.
- The credit line sits at the top of the Picks tab, visible without hovering.

## Out: the uploader

- `seventeenlands` added as a pinned dependency and to the packaging spec; its licence
  file ships with the app and the README's licence section names it.
- `seventeenlands_upload.py`: starts and stops the child process (`CREATE_NO_WINDOW` on
  Windows), passes the token through the environment, never the command line, reads the
  child's last lines for a status (running, last upload, refused version, bad token), and
  restarts it with a growing wait after a crash. Stopped before an update installs and
  when the tracker quits.
- It does not start while 17Lands' own client is running (one process check at start and
  when the switch is turned on); the Settings card then says which one is uploading.
- Settings → Features, a "17Lands" card: the switch (off), the token box with a link to
  the player's 17Lands account page, the list of what is sent, a link to their privacy
  policy, and the status line. `POST /api/settings/seventeenlands` (local origin, JSON).
  The token is kept in `settings.json` beside the AI keys and is never in a backup, a
  payload or a log line.
- Nothing about it is shown on any other page. It adds no table.

## Stages

Each stage is one agent's work and ends green on its own checks.

A. **Write to 17Lands.** The maintainer, with the five questions above. In can start
   before an answer; Out cannot.
B. **The builder.** On the Studio, against two real sets. Tests use small made-up CSV
   slices; nothing in the test suite downloads. Check: for ten cards of one set, our
   numbers against the site's by eye, and the differences explained.
C. **Ratings in the app.** The file reader, the switch, the payload fields, the dump
   entries for `scripts/dashboard_payloads.py`. Needs Drafts Stage 3.
D. **Ratings on the page.** Mock, the maintainer's approval, then the page. Needs Drafts
   Stage 5. Firefox and an 800 px tall window, both themes.
E. **The uploader.** Needs a yes from Stage A. Tests never contact 17Lands: the child is
   pointed at a fake server on 127.0.0.1.
F. **Live checks.** One real draft uploaded from macOS and one from Windows 11 with the
   maintainer's own token, then read back on his 17Lands account; one run with their client
   open to see the refusal.
G. **Docs.** `docs/DRAFT_DATA.md` as the reference, the README (the privacy section must
   say what the switch sends), `CHANGELOG.md`, Restore defaults' lists, AGENTS.md.

B can start today. C and D wait on the Drafts plan. E and F wait on 17Lands.

## Invariants to add to AGENTS.md when built

- No player's app contacts 17Lands for ratings; the app fetches one ratings file from our
  own public repository, and only once the database holds a limited run.
- The credit line and link are on the page wherever a rating is shown, at the top level.
- A new set's ratings from their site (not the public files) never appear before its 12th
  day on Arena.
- Nothing is uploaded unless the player turned the switch on and entered a token. The
  uploader is their code at a pinned version, unchanged, in its own process.
- The token never appears in a backup, a payload, a log or a command line.

## Not checked

- No public data file was downloaded: their sizes, their column names and how long a
  build takes are unknown.
- Whether 17Lands will agree to any of the five questions.
- Whether their server drops duplicate uploads.
- Whether the uploader runs cleanly as a child of a frozen (PyInstaller) build on either
  system, and how it behaves when our tracker and it read the log at once (both only read).
- The licence reading above.
