# Draft data in and out (17Lands)

Reviewed 2026-12-19. The maintainer has written to 17Lands and is awaiting a
reply. See the [integration review](17lands.md) for the source checks, file
samples, privacy concerns and draft overlay proposal. Nothing is implemented.

- **In.** Show statistics computed from 17Lands public files on the
  [Drafts](DRAFTS.md) page and eventually the overlay. They give context
  for a pick. Deck fit, synergy and the available alternatives still matter.
- **Out.** Prepare offline tests for voluntary contributions. The client
  arrangement and what can be shared remain open.

## Sources and constraints

The [review](17lands.md) links the policies, code, data samples and metric
definitions checked on 2026-12-19. Recheck them before each dependent stage.

- Public files default to CC BY 4.0 unless individually marked otherwise.
  Record the license, source and revision for every input. The publication
  targets are two weeks for draft data, three for games and six for replays.
- Curated site data has separate guidelines on attribution, automated access
  and embargoes. Respect the requested day 12 for normal releases and seven
  days for short specialty releases. Ask before automating access.
- The GPLv3 Python uploader (seventeenlands 0.1.44) handles account data,
  both players' names and history, collection, inventory, rank, progress,
  other game modes and error logs. The CLI checks the allowed version
  separately from the follower. Do not assume the package is ready to
  bundle unchanged.

## Pending questions for 17Lands

1. Which integration would they support, a separate official client, a bundled
   client or a dedicated Limited-only feed? Which client ID, version policy,
   test environment and disable mechanism should we use?
2. What is required for a useful contribution? Can we exclude older sessions,
   other formats, account inventory and raw error logs? How are duplicates,
   retries and concurrent clients handled?
3. Is a periodic maintainer download and redistribution of curated ratings
   allowed? Which formats, release delays, cache limits and credit apply?
   Is there a recommended way to discover updates to public downloads?
4. Which privacy terms, account authorization, withdrawal and attribution
   language should appear? May we describe the integration publicly?

These are review questions, not a record of which questions were sent.
Track the ratings and contribution replies independently.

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
3. **Show each metric when its data exists.** Draft statistics are targeted
   around week two, game win rates around week three. These are estimates.
   Distinguish pending, unavailable format and insufficient observations.
   Never silently substitute another queue or fetch curated ratings to fill a gap.
4. **Ratings are as of the file's date, not the day of the draft.** The page says the
   date. An old draft is judged by what is known now, and says so.
5. **Choose the contribution method with 17Lands.** Prefer a supported
   client or adapter. The stock uploader covers other formats and diagnostics.
   Do not promise Limited-only uploads with it or recreate uploads from
   incomplete tracker tables.
6. **Two independent gates.** Omit live upload capability from releases
   pending approval. After approval require separate, off-by-default informed
   consent, account authorization and an explicit list of data and time range.
   A ratings download grants no consent. Disabling stops the child and pending
   work. Restore defaults disables sharing.
7. **Protect tracking.** The tracker never waits for a contribution worker.
   Report a crash or refused version in Settings.
8. **Independent work.** The ratings builder and offline contribution tests
   can proceed independently of each other and of the Drafts page.

## In: the ratings file

**Builder** (`scripts/build_draft_ratings.py`, with pure logic in
`scripts/draft_ratings_builder.py`; run by the Studio's daily job after the deck-names
build; never run by the app, a tracker or CI; never packaged):

- Start with explicit public download links and per-file license checks.
  Keep a manifest of set, format, file kind, source URL and revision. Check
  for changes before fetching another copy. Stream gzip CSV. The public
  listing is dynamic, so agree on any automated API discovery first.
- See [headers and formulas](17lands.md). Use the CSV header names, including
  optional pick_2. Convert zero-based picks for display. Compute average
  taken at, then copy-weighted opening-hand and games-in-hand win rates,
  sample counts and records by main colors. Keep sets and queues separate.
  Defer average last seen until repeated packs can be reconciled.
- Minimum arithmetic fixture for one card in three games. A win has one
  opening copy and two drawn. A loss has one drawn. A second loss has
  only a tutored copy. Expect GIH WR 3/4 across two contributing games,
  opening-hand WR 1/1 and no contribution from the third game. A card
  with zero observations has no rate. Test before suppressing low samples.
- Store integer numerators and denominators, distinct game counts and
  per-input dates. Round only for display. Preserve the source convention
  for main colors and keep splash colors separate. Treat a second pick
  as a separate slot at the same position where verified. Flag unexpected
  second slots separately and withhold affected pick metrics until resolved.
  Keep small or ambiguous samples out of rankings. Document each metric's
  minimum sample and validate it on both sets before publishing.
- Checks before publishing, as the deck-names builder has: a set whose numbers fall
  outside sane bounds or lose most of their cards is held back and the last good copy
  kept; the app's own strict reader must accept the text.
- Publishes to a public repository (the deck-names one or a sibling), with a `SOURCES.txt`
  carrying credit, source and license links, changes made and each file's date.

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
  set not covered, switched off). Include the file revision and setting in
  the cache key. Missing files leave the history and overlay usable.

**On the page** (a mock first, as every Drafts page stage):

- Keep Arena order initially. Offer sorting by win rate when available.
  Show sample size and date. Gold marks the player's choice. Avoid grading
  picks by raw win rate or predicting wheel probability from a mean.
- Show linked credit at the top of the tab and on the overlay when used.

## Out and the approval boundary

- **Before approval** build a development-only worker and a fake receiver
  with synthetic credentials, fixtures and no external network access.
  Exercise consent, cancellations, shutdown, stale versions, timeouts,
  refused tokens, duplicate starts, retries and redaction. Check that
  pre-consent logs, raw diagnostics and unrelated formats never leave.
  No real credentials, backlog, production destination or settings switch
  in a distributed build. Do not run the stock CLI against personal logs.
- **After agreement** review the exact fields and diagnostics, distribution
  license, notices, authentication and release procedures. Prefer system
  credential storage and private IPC. Never put tokens in logs, command
  arguments, status replies, backups or child output. Require a successful
  version check before sending. Test overlapping clients and uncertain
  acknowledgements against the agreed duplicate policy. Process detection
  alone cannot prove a second uploader is absent.
- Keep the tracker independent. A separate worker stops on disable, exit
  and update. Use CREATE_NO_WINDOW on Windows. A settings card explains
  scope, links the privacy policy, reports confirmed status and offers
  disconnect. Restrict changes to local-origin JSON. If direct sharing is
  unavailable, point players to the official client.

## Stages

Each stage is one agent's work and ends green on its own checks.

A. **Contact made.** Await separate decisions on contributions and curated
   ratings. Public-file work and offline tests can proceed.
B. **The builder.** On the Studio, against two real sets. Tests use small
   made-up CSV slices and never download. Reproduce the [MSH counts](17lands.md#full-file-check)
   and check a second set independently. Include duplicate copies, a
   missing pick_2 column, quoted commas, split names, tutors, no games,
   a losing game and unmapped printings. A manual site comparison is
   useful only with matching populations, filters and dates.
C. **Ratings in the app.** The file reader, switch, payload fields and dump
   entries for `scripts/dashboard_payloads.py`. Needs Drafts Stage 3.
D. **Ratings on the page.** Mock, the maintainer's approval, then the page. Needs Drafts
   Stage 5. Firefox and an 800 px tall window, both themes.
E. **Offline contribution tests** can start now. Production work depends on
   the answer to Stage A and the privacy checks above.
F. **Live checks** only with 17Lands' agreement and an explicitly consenting
   tester. Validate macOS and Windows, including a duplicate-client scenario
   in their approved environment.
G. **Docs.** `docs/DRAFT_DATA.md` as the reference, the README (the privacy section must
   say what the switch sends), `CHANGELOG.md`, Restore defaults' lists, AGENTS.md.

B and offline E can start today. C and D depend on the Drafts plan.

## Invariants to add to AGENTS.md when built

- No player's app contacts 17Lands for ratings; the app fetches one ratings file from our
  own public repository, and only once the database holds a limited run.
- The credit line and link are on the page wherever a rating is shown, at the top level.
- Automated curated ratings require explicit permission and the agreed embargo.
- Nothing is uploaded without provider approval and separate player consent.
- Keep tokens out of backups, dashboard responses, logs and command lines.

## Still to verify

- Full builder runs, publication schedule, sample thresholds, ambiguous
  names and metric comparisons beyond the [MSH check](17lands.md#full-file-check).
- 17Lands' response, client support and duplicate handling.
- Licensing, privacy and packaging checks for the agreed integration on both platforms.
