# 17Lands integration review

Reviewed 2026-12-19. The maintainer has contacted 17Lands and is awaiting a reply.
No third-party upload or automated ratings access has been agreed. This review
used public files and source code. No client was run and no player data was sent.

| Work | What can start now | What still needs verification |
| --- | --- | --- |
| [Limited history](DRAFTS.md) | Local log parser, synthetic fixtures, storage, catch-up and history | Current Arena captures per format, including a resume |
| Draft overlay | Fixture preview and a read-only view of the current pack and pool | Which cards are available **before** a pick, especially the first one |
| [Public ratings](DRAFT_DATA.md) | Build a small attributed file from licensed downloads | Reproduce MSH counts, validate a second set, check coverage and update cadence |
| Curated site ratings | Design a missing-data state | Permission for automated access and redistribution, publication dates and caching |
| Contributions | Offline tests of consent, process lifecycle, error handling and duplicate prevention | Accepted client, fields, history scope, consent, deduplication and a sanctioned live test |

## Evidence for the parser

The [Python follower](https://github.com/rconroy293/mtga-log-client/blob/b87160b65cfe5be1ff9f526cecacf6405147b198/src/python/seventeenlands/mtga_follower.py#L514-L567)
and [Windows parser](https://github.com/rconroy293/mtga-log-client/blob/b87160b65cfe5be1ff9f526cecacf6405147b198/src/cs/mtga-log-client/LogParser.cs#L882-L1130)
both read Arena log messages. The Python file matched the one in
[seventeenlands 0.1.44](https://pypi.org/project/seventeenlands/0.1.44/).
Both read **separate** draft and course IDs from [draft completion](https://github.com/rconroy293/mtga-log-client/blob/b87160b65cfe5be1ff9f526cecacf6405147b198/src/python/seventeenlands/mtga_follower.py#L1035-L1048).
Use that link when present. No ID equality assumption is needed.

I checked 12 string literals from [public scanner tests](https://github.com/carloscrespog/MTGA_draft_17lands/blob/c5dc468df70d9e0861bc38f6b8a9e07c731bd30d/tests/test_log_scanner.py)
(lines 20, 130, 161, 191, 424, 559, 845, 872, 1146, 1296, 1327 and 1377)
with the project's LineBuffer, parse_json_from_body and parse_nested_json_field.
For bare response bodies I supplied a synthetic timestamp header. These are
individual examples, not complete sessions or an end-to-end parser test.

- **Premier.** The first pick can be recovered from LogBusinessEvents with
  CardsInPack and PickGrpId, sometimes inside request → Payload. That line
  already knows the pick. A subsequent Draft.Notify has a comma-separated
  PackCards and one-based SelfPack and SelfPick. A [published log excerpt](https://note.com/haderaaine/n/nd1ddbd274fdf)
  also shows a notification before a pick request. Do not promise live P1P1.
- **Pick-Two.** [The same draft, pack and pick](https://github.com/carloscrespog/MTGA_draft_17lands/blob/c5dc468df70d9e0861bc38f6b8a9e07c731bd30d/tests/test_log_scanner.py#L1296-L1327)
  has one PickGrpId and two GrpIds. Keep both slots, reconcile by position,
  preserve repeated copies, and never let a partial observation erase a full
  one. An outgoing request alone is provisional. Test both arrival orders.
- **Quick.** A nested BotDraft Payload with DraftStatus PickNext has zero-based
  numbers. Pack 0 pick 4 had ten cards and four earlier picks. The request's
  PickInfo had CardId null and one CardIds entry. An unordered pool can restore
  counts only. Never assign a card to an unseen pick.
- **Sealed.** One DSK Course in DeckSelect contained 84 CardPool entries.
  Use the actual contents. A submitted deck may include added basics.

Write small invented fixtures reproducing these shapes. Test an entry split
across polls, rotation, reconnects and stale catch-up racing live updates.
A locally captured log is most valuable for ordering, timing, missing data
and transitions. Never force a restart in a timed human draft.

## Public files and metrics

[Public datasets](https://www.17lands.com/public_datasets) default to
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) unless otherwise
marked. Credit 17Lands, link the source and license, retain applicable notices,
and state that Tapps computed the figures. Recheck each file's terms. The
[usage guidelines](https://www.17lands.com/usage_guidelines) distinguish these
files from the curated site. For alternate displays of curated numbers they
request waiting until day 12 on Arena, seven days for short specialty sets,
and discourage automated API scraping without permission. A date passing
does not establish an API agreement.

I checked the first 64 KiB of both FDN files and the complete MSH files.
The sizes below are compressed. No production builder exists yet.

| Set | Draft file | Game file | Header difference |
| --- | --- | --- | --- |
| FDN | [189,717,506 bytes](https://data.17landscapes.com/analysis_data/draft_data/draft_data_public.FDN.PremierDraft.csv.gz) | [59,955,163 bytes](https://data.17landscapes.com/analysis_data/game_data/game_data_public.FDN.PremierDraft.csv.gz) | pick only |
| MSH | [108,344,950 bytes](https://data.17landscapes.com/analysis_data/draft_data/draft_data_public.MSH.PremierDraft.csv.gz) | [31,463,893 bytes](https://data.17landscapes.com/analysis_data/game_data/game_data_public.MSH.PremierDraft.csv.gz) | pick and optional pick_2 |

Both draft samples start at pack_number 0 and pick_number 0. Card columns
use names. Resolve them against the event's card pool, with explicit handling
for split faces and bonus sheets. Skip ambiguous mappings. The tracker's
old 17Lands CSV helpers in card_database.py have no startup caller.

Follow [17Lands metric definitions](https://www.17lands.com/metrics_definitions).
GIH WR weights a game by opening_hand_X + drawn_X for the card, excluding
tutored_X. One copy in the opener and two drawn contribute three observations.
Opening-hand WR uses opening_hand_X alone. Report the observation count and
distinct games separately. Average last seen counts a wheeled copy only on
its last appearance. Omit it when pack identity cannot be established.
Statistics describe the sample. They cannot determine the right pick for a pool.

## Full-file check

On 2026-12-19 I streamed the two MSH Premier Draft downloads above. Both
reported Last-Modified 2026-11-22. These are independent checks of the files,
with calculations by Tapps using [17Lands public data](https://www.17lands.com/public_datasets)
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Use these expectations only for matching input bytes.

| File | SHA-256 | Data rows | Distinct draft IDs |
| --- | --- | ---: | ---: |
| Draft | `64100d71db77e0f0ef8ba893b259a1024eb6d15816db337c7758e7d96bc29cf7` | 2,882,562 | 68,633 |
| Game | `8a6bd93a5d50554a3d87703e93624d09e638dc6dd03eda12be9c3f2925484edf` | 377,514 | 67,808 |

- All 67,808 game-file draft IDs occurred in the draft data. Another 825
  occurred only in the draft file. Compute metrics separately. Joining
  every pick to every game would multiply observations.
- 68,609 drafts contain 42 positions and 24 contain 41. One lacks the first
  position. All 68,632 recorded first positions had 14 cards. Three packs
  had one card at zero-based pick 12. Five rows had a nonempty `pick_2`.
  Preserve and report these exceptions. A second value alone cannot identify
  a Pick-Two queue. Historical coverage says nothing about live timing.
- Parse `won` explicitly as True or False. There were 211,723 winning rows.
  **Hero in Training** had 47,706 winning observations out of 77,996
  opening and drawn copies (61.165% rounded to three decimals). Counting
  games instead gives 38,394 of 63,381 (60.577%). Opening copies alone
  gave 18,230 of 30,351. As a separate primary-pick check, 31,957 rows
  named the card in `pick` and summed to 123,666 one-based pick numbers.
- All 339 names in each file matched the current local Arena card index
  by exact name. Only 281 matched with a printed MSH set restriction,
  and 114 matched multiple Arena IDs across sets. Resolve the logged ID
  to its own name first, then look up that name in the event's ratings.
  Keep the original printing. Do not choose an arbitrary ID from a name.

Use invented miniature CSVs for automated tests. Reproduce the full counts
on maintainer hardware before publishing. See the [build checklist](DRAFT_BUILD.md).

## Overlay proposal

Use the existing deck-page poller and an optional draft field in /api/overlay,
independent of game_active. Change the ETag on live pack, pool, phase, ratings
or visibility changes. Only fresh evidence of an open pack may show its cards.
On submission clear it while waiting for the next pack. A late business event
can repair history without reopening a pack. Hide on exit, stale state or
disconnect. A real game always restores the usual panels. Test opponent-only
mode, both bar styles, preview, pinned click-through and short screens.

Start with pack and pick, cards in log order, pool colors and curve. Use
fixture previews until the [live validation and policy checks](DRAFT_BUILD.md#4-validate-by-capability-before-release)
pass. Only then offer
cached statistics with sample size, source and date when the set and format
match. No per-pick network requests, auto-picks or Arena control. Keep a
missing rating blank. Test the first pick, resume, two identical cards and
the transition into deck building separately. Keep Sealed pool-only.

## Contribution boundaries

The [client source](https://github.com/rconroy293/mtga-log-client) is GPLv3.
That license addresses code reuse. It does not establish service access.
Check [terms](https://www.17lands.com/terms_of_service) and
[privacy](https://www.17lands.com/privacy) again before activation.

- The stock follower can read earlier logs and other formats, send both
  screen names, game history, player ID, deck, collection, inventory, progress
  and rank, and [include recent raw lines and a traceback in error reports](https://github.com/rconroy293/mtga-log-client/blob/b87160b65cfe5be1ff9f526cecacf6405147b198/src/python/seventeenlands/mtga_follower.py#L363-L373).
  A promise to share only new Limited events requires a different agreed path.
- The [CLI](https://github.com/rconroy293/mtga-log-client/blob/b87160b65cfe5be1ff9f526cecacf6405147b198/src/python/seventeenlands/mtga_follower.py#L1673-L1750)
  reads its own config and logs token fragments. Its version check is outside
  Follower. Pointing it at a fake host also changes previous-log handling.
  A child process alone solves none of these issues.
- Until approval, use synthetic logs, fake credentials and an in-memory receiver
  or loopback with external traffic blocked. Keep production transport and
  credential entry out of distributed builds. No backlog of pending uploads.
  Ask for an approved Limited-only path, a distinct client identity, allowed
  diagnostics and duplicate handling. If unavailable, link to their
  [own client](https://www.17lands.com/getting_started) for voluntary contributions.
