# Portable replays and coach feedback

**Proposal • 19 December 2026 • No implementation yet**

**Recommendation — ship the round trip through files first.** A player sends
one `.tappsreplay`. The coach opens it in Tapps, marks decisions and downloads a
reviewed copy. The player opens that copy and jumps straight to each comment.
Neither person needs to import a game. Add **Copy feedback as text** for email
in the same release. Decide whether to offer **Save feedback to this game**
after testing that workflow with a player and coach.

[Compare options](#where-to-stop) · [Measurements](#read-only-feasibility-check) ·
[Player and coach guides](#proposed-how-tos) · [File design](#a-make-one-game-portable) ·
[Saving feedback](#c-optional-player-side-integration) · [Release checks](#release-checks)

The most useful feature is getting back to the decision. For example, a coach
can pause just before blockers, press **B** and write “What happens if you let
the two damage through and keep both creatures?” The player clicks that
comment, sees the same board, then steps forward to compare what they did.
A turn number alone can leave several possible decisions.

## Where to stop

| Deliverable | What the player receives | Work and trade-off |
| --- | --- | --- |
| Available today | MP4 or clip, optional PDF, email from the coach | No development. Works for coaches without Tapps. The player has to find each decision again. |
| A. Open a replay file | Interactive playback, feedback sent separately | Build the file format, privacy controls and isolated viewer. A useful pilot, especially if coaches already work by email. |
| **B. Return a reviewed copy** | **Playable game with a summary and clickable comments, plus optional text** | **Recommended first public release.** Add editing and downloading in the file viewer. No schema change, account, upload service or matching against game history. |
| C. Save feedback on the original | Comments on the player's normal replay and Game Detail, included in backups | Feasible, with extra work for matching, duplicate reviews, data retention and recovery. Make this an explicit player action. |

Use **Open replay file** for a temporary view. Keep **Export video** for MP4.
Reserve **Save feedback to this game** for the one action that writes to the
player's history. Avoid a general-purpose game import. A second file type
containing only comments would make the player keep track of the exact original
and would fail as a standalone reply. Reconsider only if file size becomes a problem.

## What the current tracker can do

The [replay contract](../REPLAY_FORMAT.md) already separates capture, serving
and playback. [replay_for_game](../../src/mtga_tracker/replay_builder.py) builds
one enriched stream for `GET /api/replay?id=`. It includes both seats, card
facts, the opening deal, timed events, turn boundaries, action text, fidelity
and limitations. [ReplayPage](../../ui/src/replay/components/ReplayPage.tsx)
loads it and [ReplayViewer](../../ui/src/replay/components/ReplayViewer.tsx)
plays it. Freeze that stream at export so the coach can step, seek, search,
inspect cards, change speed and jump to combat with the existing viewer.

“Original” here means the interactive Tapps replay as built on the player's
machine, with identifying details removed. It cannot recover actions Arena
omitted or turn a reconstructed game into a recording. The tracker does not
retain the original GRE log for every game. The [raw log proposal](RAW_LOG_ARCHIVE.md)
is independent. No need to ship a log, fixture dump, SQLite rows, backup,
video, card images or executable content.

### Read-only feasibility check

On 19 December I ran the current builder against finished games with event rows
in one local history. These are compact UTF-8 `encode_stream` sizes before
privacy edits, the file wrapper and comments. Only aggregates are recorded here.

| Replay | Games | Median | 95th percentile | Largest | Most events |
| --- | ---: | ---: | ---: | ---: | ---: |
| Recorded | 314 | 67 KiB | 141 KiB | 297 KiB | 774 |
| Reconstructed | 1,097 | 69 KiB | 153 KiB | 396 KiB | 981 |

- All 1,411 built. One recorded game triggered the existing validator's hand
  count diagnostic. Investigate with a synthetic regression case before launch.
  A successfully built stream still needs validation. These figures describe
  one history, they do not establish an upper bound.
- Of 263,915 events from the first turn onward (or the entire stream without a
  turn), 12,129 had no `row_id`. I simulated [anchorAt and pinPlacements](../../ui/src/replay/bookmarks.ts)
  with [momentSeq](../../ui/src/replay/scrub.ts), including the opening deal
  boundary. In 87 positions across six recorded games, saving and reopening
  a pin this way would land on a different event. These are possible positions,
  not counts of real bookmarks.
- I rebuilt each game's rows in memory and compared ordered event fields
  excluding `row_id`, `log` and `text`. Renumbering source event IDs in read
  order changed zero comparisons. Clearing the builder's Arena card facts
  changed 327 comparisons, including 306 changes in event count. This simulates
  missing metadata. An actual import failure rate would need field testing.

**Implication.** Start with plain JSON and keep the whole playable snapshot in
the reply. Use an event's `seq` inside that snapshot. Require an exact timeline
match before using it in a newly built local replay.

## Proposed how-tos

Publish these as separate, linkable **For players** and **For coaches** sections
in `docs/SHARING_REPLAYS.md` when B ships. Link them from the
[Replay guide](../../README.md#replay-beta), Quickstart, Replay list and file
viewer. Include annotated screenshots of export, opening a file, a saved pin
and downloading the reply. Put the short steps in the app too, available
offline. Only publish steps for features in the installed release.

### For players — send one game

1. Finish the game. Open **Replay** and select it, or use **Watch replay**
   from Game Detail. Check the result, format and game number. For a Best-of-3
   send a separate file for each game you want reviewed.
2. Choose **Export replay file** beside **Export video**. Check the preview.
   It shares the full game, including your hand and draws, even if a clip
   is selected or Hindsight is off. Reconstructed games show their limitations.
   Your private notes, existing bookmarks and AI answers stay out.
3. Optionally enter one question, such as “Could I have played around removal
   on turn 5?” Check that it contains nothing private. Choose **Download replay**.
   Keep the original game in Tapps and the downloaded file until you get a reply.
4. Attach the `.tappsreplay` to a message yourself. Include which game you
   mean and this instruction for the recipient.

   > In Tapps Tracker, choose Replay → Open replay file. Use B to mark a
   > decision and N for overall feedback. Send me the reviewed copy or paste
   > the feedback into your reply.

5. If the recipient cannot use Tapps, choose **Export video** instead. An
   attachment service that rejects the file is another reason to use MP4 or
   a mutually agreed private transfer method. Never send a tracker backup.

### For coaches — review and return

1. Save the attachment. In a compatible Tapps Tracker, open **Replay → Open
   replay file** and pick it. An empty game history is fine. Use a desktop
   window at least 900 px wide for the table. You can leave Arena closed.
2. Read the player's question and the fidelity badge. The bottom seat and
   “You” in the actions refer to the sender. Hindsight starts off. Leave it
   off to judge a decision using what the player knew then.
3. Play or step to a decision. Search **Actions** or press **C** for the
   next combat. Press **B**, type a comment and choose **Add to review**.
   Click a pin to check its position, edit the comment or remove it.
4. Press **N** for **Overall feedback**. Add a takeaway or practice goal.
   Check the feedback list in game order. Entries are in this tab until
   you download a copy. Download a working copy before taking a break.
   Reopen that copy to continue.
5. Choose **Download reviewed copy**. Check the filename in Downloads and
   reopen it to verify your work before closing. Send the new
   `…-reviewed.tappsreplay` back yourself. The sender's original stays as it was.
   For email only, choose **Copy feedback as text** and paste into your reply.
   Check the pasted text before closing.

### For players — read the reply

1. Save the new attachment. Choose **Replay → Open replay file** and open
   the file ending in `-reviewed.tappsreplay`. Check the question and summary.
2. Choose a comment to pause at its event. Step back to test another line.
   Use **Previous comment** and **Next comment** to work through the game.
3. Keep the reviewed file so you can revisit it. Closing the tab removes
   this view. To keep a takeaway in Tapps today, copy the words, open the
   original game and add them to your own note. Existing notes can be used
   in reports and AI Coach requests.
4. **Only after C ships**, open the original game in Replay and choose
   **Save feedback to this game**. Select the reviewed file, check the
   local game and feedback preview, then confirm. If the timelines differ,
   open the reviewed file on its own. No feedback is lost from the file.

### Reminders at the point of use

| Location | Suggested text or behavior |
| --- | --- |
| Replay list, including loading, error and empty history | **Open replay file** · “Watch a shared game without adding it to your history.” Beside it, **How sharing works** opens the two short guides. |
| Export preview | “One whole game, including your hand and draws. Anyone with the file can open and forward it.” Show game number, fidelity, shared question and a checklist of included and excluded data. |
| File viewer, persistent header | **Shared replay** · “You’re watching the sender’s game. Nothing here goes into your game history.” Show **Player question**, **Feedback (3)** and a visible **Download reviewed copy**. |
| Editor and exit | “In this tab only. Download a copy to keep your changes.” On leaving with edits offer **Download copy**, **Keep reviewing** and **Discard**. |
| After download starts | “Check Downloads for the reviewed copy and send it back. Tapps hasn’t sent anything.” Keep the draft and offer **Download again**. |
| Reviewed file | “Click a comment to see the decision. Keep this file to come back later.” Offer **Copy feedback as text**. |
| C confirmation | “Add 1 summary and 3 comments to Game 2? Your notes, bookmarks and review status stay the same.” Show local date, decks and result. |

## A. Make one game portable

### Export and privacy

1. Document the new file contract alongside [REPLAY_FORMAT.md](../REPLAY_FORMAT.md)
   before coding. Leave capture, normal replay responses and MP4 exports alone.
   Add a read-only `GET /api/replay/file?id=…` on the selected database. Build
   a fresh snapshot through the existing builder, with access to both original
   display names for scrubbing. Require a saved, finished game with events.
   Return `no-store` and bypass the response cache for the fresh file ID.
   The browser adds the optional question locally and starts the download.
2. Construct an explicit field list for every event kind. Preserve sequence,
   elapsed time, player seat, card facts, board changes, hidden zones, game
   number, format, outcome, fidelity and limitations. Keep only referenced cards.
   Replace names with Player and Opponent, omit both deck names and absolute
   game and turn timestamps. Replace local game, row, session, match, account
   and participant identifiers with file-local references where needed.
   Use a neutral suggested name such as `replay-7D4K-game-2.tappsreplay`.
3. Check action text **and** segments, stack text, ending reasons, labels,
   card keys and other free text. Reuse the shared name rules and fixtures.
   Rebuild text from structured data or omit unsafe text, including unexpected
   links, identifiers and ambiguous one-character names. Decline export if
   safe playback cannot be produced. The existing
   [video anonymizer](../../ui/src/replay/export/anonymize.ts) only targets
   the opponent. The replay header already calls the player “You”, so a
   browser-only scrub cannot depend on that header to know their actual name.
4. Exclude deck lists, sideboards, notes, review reasons, personal bookmarks,
   saved AI replies, raw payloads, settings, arbitrary URLs and paths. Never
   add hidden opponent identities. Preserve the user's own visible hand and
   any later public reveals already in the replay. Explain that context,
   distinctive decks and typed questions or feedback can identify someone.
   Files are readable and editable, with no access controls or recall.
5. Compare the exported snapshot to the currently open replay. If the timeline
   changed while it was open, ask the player to reload before exporting.
   No silent change to the game under review.

### One file, two states

Use uncompressed UTF-8 JSON with one outer format version independent of
`stream.version` and capture `replay_version`. The following is a shape sketch,
with placeholders for full values.

```json
{
  "kind": "tappsreplay",
  "file_version": 1,
  "share_id": "<random UUID for this export>",
  "game_ref": "<opaque match check for the original game>",
  "timeline_ref": "<versioned fingerprint of playable events>",
  "stream": "<sanitized stream object>",
  "question": "Was it safe to attack on turn 5?",
  "feedback": {
    "review_id": "<random UUID for this review>",
    "summary": "Count the damage they can deal next turn before attacking.",
    "moments": [
      { "id": "<UUID>", "seq": 138, "turn": 5, "elapsed_ms": 94100,
        "comment": "Which blocker do you need to keep?" }
    ]
  }
}
```

- Start with `feedback: null`. One review per copy. Independent coaches start
  from the original and get distinct review IDs. Reopening a working copy
  keeps its review ID. The downloaded copy preserves the game, question and
  references. Allow edits only to feedback. Determine state from content,
  never from the filename. Do not imply verified authorship.
- Keep the portable stream type distinct from `ReplayStream` where fields
  are absent. Adapt it in memory for playback without inventing dates or
  routable IDs. Preserve the original `seq` values. A feedback position must
  exist in the navigable range from `openingEndIndex`. Derive turn and elapsed
  time from that event. Display event numbers using the viewer's convention.
- Define the two matching fields during A so early files can work with C.
  Generate `game_ref` from a versioned, unambiguous encoding of the random
  share ID and the local game's ID using a standard SHA-256 library. This
  supports comparison against a game the player chooses without exposing a
  raw session-scoped ID or keeping an export registry. Guessable IDs may
  still be linkable. Treat the value as a consistency check only.
- For `timeline_ref`, specify one canonical representation of the sanitized
  player seat, fidelity, game number, opening state and every ordered event's
  sequence, elapsed milliseconds, turn, phase, step, kind and gameplay
  fields, including card identity and targets. Normalize object references
  consistently. Omit cosmetic text, artwork, absolute dates, row IDs and
  mutable deck labels. Hash this with the share ID and a format discriminator.
  Use fixed field ordering, integer time conversion and shared Python/TS test
  vectors. Reject mismatches, even when the file still parses. Neither check
  proves a file is genuine. Only the local game can supply local facts.

### Open a file without touching the coach's history

- Put the picker above [ReplayListPage](../../ui/src/components/ReplayListPage.tsx)'s
  games request states. Support a dedicated lazy `#/replay-file` route that
  also works directly with no local games. Choose the file inside that route.
  Refresh asks to choose again. Do not put names, file contents, paths, event
  IDs or positions in browser history. Keep the route separate from
  `#/replay/<game_id>`. A file must never select a database row.
- Split `ReplayViewer` into shared controls/scene and separate local and file
  containers. The local container owns `useReplayBookmarks`, `ReplayGameNotes`,
  `useReplayCoach`, local card links, position hashes and video/clip commands.
  Only mount the relevant container. Hiding buttons is insufficient because
  [useReplayBookmarks](../../ui/src/replay/hooks/useReplayBookmarks.ts) loads
  the local list on mount. Use isolated preferences and no AI calls, library
  actions, backup routes, tracker attachment or writes for a shared game.
- Read the file in the browser. Keep contents, feedback, textures and undo
  state in memory only. Dispose on close or file change. Do not persist a
  recent-file list, browser draft, analytics event or image-cache entry.
  The user controls downloaded copies. The normal tracker can continue
  tracking its owner's own games independently.
- Provide generated card faces offline. For printed art offer **Load card
  images** per open, explaining that card identifiers go to Scryfall. Build
  requests only from validated card identifiers using Tapps' existing rate
  limits, fixed destinations and a memory-only cache. Never use a URL from
  the file. Cover prefetch, hover and retries as well as the table itself.
  Keep art off if this isolation is incomplete.

### File reader guardrails

Start with proposed limits of 5 MiB before reading, 10,000 events, 500 cards,
500 turns and 50 comments. Bound nesting, per-event lists, text, identifiers,
numbers, generated textures and total rendering work. Tune with long token
games on both platforms. Export and open enforce the same limits, reserving
room for a full reply. Never truncate a game to fit.

Validate before mounting the scene or requesting images. Check exact supported
versions, typed fields, enums, two seats, ordered sequences, monotonic time,
turn ranges, references and valid moment targets. Reject duplicate keys,
unsafe object keys, nonfinite values, unsupported event kinds, impossible
counts, binary archives and malformed files. Use bounded parsing with a
cancellable worker and a viewer error boundary. Render plain text only.
Do not rely on the extension, TypeScript types or the existing producer
diagnostics as an untrusted file reader. Provide clear errors for wrong
file type, newer format, oversized data and damaged content. Keep the
current review intact after a failed open. Maintain known-good files for
every supported version and never silently discard fields on re-save.

## B. Return a reviewed copy

- Reuse the playback clock, keyboard handling, timeline geometry, bookmark
  editor and note layout. Use a separate in-memory list, keyed by file event
  sequence. Pause and capture the event when **B** is pressed. A second **B**
  at that event edits the existing pin. Allow an empty pin, removal with Undo,
  keyboard navigation and a summary without pins. **N** opens the summary
  without loading the coach's own reasons. Do not intercept shortcuts while typing.
- Start with a 600-character question, 4,000-character summary and 200
  characters per pin. Show limits while typing. Give feedback its own labeled
  marker shape, distinct from personal gold bookmarks and blue AI markers.
  Separate the lists and allow coincident pins when C is added.
- Keep a visible edited state including text still being typed. Resolve
  unfinished edits before download, replacing the file or leaving. Guard
  in-app navigation, Back, reload and tab close while dirty. Do not promise
  crash recovery. A browser download request cannot establish that a copy
  was kept. Retain changes until the user confirms they saved it or discards
  them. Allow a working copy and a retry without losing position.
- **Copy feedback as text** includes overall feedback, then one line per
  moment in playback order. Use the event's original clock, independent of
  playback speed, and a safe action label. Offer selectable text if clipboard
  access fails. Exclude names, file paths, local URLs and internal IDs.

> Game 2 · Overall — Count the damage they can deal next turn before attacking.
>
> Turn 5 · 1m 34s · Declare attackers — Which blocker do you need to keep?

**Pilot decision.** Ask a coach with empty history to return two decisions,
then have the player find both without instructions from the developer. If
the files and email cover the workflow, stop here. Prioritize C if players
keep losing copies or repeatedly want feedback next to their own bookmarks.
If they need deck construction context, assess an explicitly shared deck
list separately. Never expand the exported data silently.

## C. Optional player-side integration

**Save a separate human review against an existing local game.** The player's
note, review reasons, Nothing to learn, live pending state and personal
bookmark limit stay intact. A coach's comments alone must never mark a game
reviewed. Keep them out of AI prompts, reports, public shares, subsequent
replay exports and the player's usage metrics. Full local backups do include
them. Explain this before saving.

### Match, preview, confirm

1. Start from the **local** replay. The player chooses the returned file.
   Parse and verify it with the same reader as A. Require nonempty feedback.
   Send only the local route's game ID, file version, share ID, matching
   fields, feedback and a client request ID to a proposed local JSON
   `POST /api/replay-feedback/preview`. Never upload the foreign stream or
   pass a file-supplied ID to a local game lookup.
2. Use the selected database. Read the game, rebuild the current portable
   projection, recompute both checks and verify every supplied position,
   turn and elapsed time. Show local action labels and the exact proposed
   additions. Never guess by opponent, deck name, date, result or nearest
   turn. A different game in the same match must fail.
3. Treat a missing or deleted game, changed timeline, unsupported version
   or inconsistent anchor as a refusal with **Open reviewed copy** and
   **Copy feedback as text**. Never create, repair or restore a game here.
   A correct game on another machine can qualify if a backup preserved
   the game ID and the rebuilt timeline matches.
4. Confirm the whole review in one action. `POST /api/replay-feedback/save`
   accepts the same bounded payload and explicit confirmation tied to the
   preview. Verify again server-side, including the selected database and
   any prior review revision. Build expensive replay data outside the write
   lock. Recheck source and revision freshness inside the short
   `WRITE_LOCK` + `BEGIN IMMEDIATE` transaction. Abort on a changed source,
   stale preview, busy database or failed insert. Require a fresh preview
   after conflicts. Use existing local-origin, content type and size checks.
   Size the request cap for maximum encoded Unicode feedback.
5. Reopening an identical reply says **Already saved**. A changed reply with
   the same review ID shows a comparison and offers **Keep current** or
   **Save as new revision**. Retain the previous revision. Different review
   IDs coexist, including two coaches marking the same event. Offer immediate
   Undo of the newly saved revision and later **Remove feedback** with a
   clear scope. Never silently overwrite, merge by text or remove personal data.

### Storage and maintenance

- Add a numbered migration at implementation time and matching baseline.
  Suggested `replay_feedback` fields are local game ID, share ID, review ID,
  content digest, timeline version and reference, overall text and local
  save time. Each distinct content digest under the same game, share and
  review is a revision. A unique key prevents duplicate saves across tabs.
  Store moments in `replay_feedback_moments` keyed by revision and moment ID
  with sequence, turn, elapsed milliseconds and comment. Index by game.
  Derive labels locally. Keep neither a foreign copy of the game nor raw files.
- Read through an uncached `GET /api/replay-feedback?game_id=…` for a single
  game. Without tables answer unavailable and refuse saves until the tracker
  migrates. Recheck the timeline against the **actual displayed stream** on
  every load before placing pins. If a later build diverges, show the text,
  turn and time with “Exact position unavailable”. Disable incorrect jumps.
  Keep the reviewed file as the reference for exact playback.
- Show **Coach feedback** in Game Detail and the local Replay viewer. Provide
  a list, a show/hide toggle and jump controls. Use an ID-based feedback
  link that rechecks the timeline before seeking. On narrow screens keep the
  text accessible. Refresh open readers after save, Undo or removal. A
  deliberate **Copy** lets players reuse words in their own notes.
- Add both tables to reset handling and game deletion, including counts in
  previews and deletion of children first. Ensure Bo3 deletion takes the
  whole match. Cover old schemas, restore loss previews, tombstones and
  backup merge. Skip generic table copying, merge only for retained games
  by the unique revision key and map child IDs. Keep divergent feedback
  readable without activating mismatched pins. Disclose that merging an
  older backup can restore removed feedback unless deletion tracking is added.
  Update `AGENTS.md`, the backup and review guides and release notes when built.

Direct insertion into `game_annotations` and `replay_bookmarks` would save
some UI work but would mix authors, risk overwriting the player's text,
change Review counts and collide with the existing one-bookmark-per-moment
rule. [Bookmark storage](../../src/mtga_tracker/replay_bookmarks.py) also
depends on database event IDs that can change on merge. The separate tables
avoid that coupling. Leave automated matching across a whole history,
multiple reviewers in one file, whole-match packages, cloud sharing,
accounts and OS file associations for separate decisions.

## Release checks

| Gate | Acceptance checks |
| --- | --- |
| A — playback | Round-trip synthetic recorded versions 1–3 and reconstructed games, both seats, Brawl, Best-of-3 game 2, mulligans, no turn header, hidden draws, tokens, double faces, attachments and silent combat steps. Compare reducer state at every event with the original after privacy mapping. Verify result, elapsed time, navigation, limitations and offline faces. |
| A — privacy and isolation | Use synthetic identifying strings in every text field and filename, including Unicode and links. Inspect serialized bytes. Try an empty history and a coach database with a colliding game ID. Assert no game-specific API reads, writes, file-derived storage, external requests by default or carryover after reopening. Check hover, shortcuts and tab visibility. |
| A — resilience | Test wrong extension/content, duplicate fields, unknown versions and event kinds, bad references, oversized and deeply nested input, unsafe URLs, script-like text and high rendering cost. No partial scene, network activity or loss of an open draft. No private files in git. |
| B — handoff | Exchange a file between macOS and Windows in both directions. Check Chrome, Firefox, Edge and Safari where supported. Verify a pin at the first and last playable events, two events in the same second and a silent step. Reopen a working copy, edit it, test cancelled downloads, retry, offline email copy, keyboard access and exit warnings. |
| B — usability | Test below and at 900 px, at 1366×768 and on a large display. Keep file actions accessible, controls clear of the table, comments readable and focus visible. Confirm the coach can start with zero tracked games. Verify ordinary bookmarks, AI markers, Share and MP4 still work. |
| C — persistence | Test wrong game, matching restore, renumbered rows, changed card facts, stale preview, mismatched timeline after upgrade, duplicate submission, newer revision, second coach, full personal bookmarks, locked DB and rollback. Check delete, reset, backup, merge and Undo. Verify personal notes, Review totals, prompts and game statistics stay unchanged. |

For implementation run the repository's full Python suite and the dashboard's
Vitest, TypeScript, lint and production build checks. Include immutable
sanitized file fixtures, matching vectors, invalid files generated in tests,
and a two-profile browser test. Verify packaging on both platforms. Ship the
in-app help, screenshots, guide and changelog with each public stage. Move
completed behavior to the reference docs and retire the plan when settled.
