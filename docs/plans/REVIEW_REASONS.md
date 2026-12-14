# Review reasons: tags become reasons, and every reason can be edited

Status: planned, nothing built. Wait until the reason work in progress (the new loss
starters in `review_store.py`) is committed before starting.

## Why

Your take on the game page has two ways to say what decided a game: the reason chips,
which the Review page counts, and a free-text Tags line, which nothing counts. The chips
cover what tags were for, and the list of built-in reasons keeps growing. The Tags line
goes, and every tag a player wrote becomes a reason. The player can then rename, hide,
delete or add any reason, built-in or their own, for wins and losses, in Settings.

The rule for players who used tags a lot: **nothing they wrote is lost, and nothing they
counted stops counting.**

## What the player sees

### Game page and Review page

- Your take loses the Tags line. The row under the note holds the save status and
  Bookmarks.
- After the chips, a small **Edit reasons** link opens Settings → Review reasons
  (`#/settings?section=settings-review-reasons`).
- The Review page's **Manage reasons** in What repeats becomes the same link. Its
  switches move to Settings, so reasons have only one editor.
- The **Your older tags, grouped** block and its **Add as a reason** are removed: the
  update has already done that for every tag.
- Once, after the update, the Review page shows a note that can be dismissed: "Your tags
  are now reasons: 6 shown, 18 hidden. Tidy them in Settings → Review reasons." Only
  when the conversion made any reasons. Dismissed in localStorage
  `tapps.review.tagsConverted`.
- Wording sweep: "notes and tags" becomes "notes and reasons" wherever a page, the deck
  report dialog or a PDF option says it (grep `tags` in `ui/src` for the list). Deck
  Manager's deck tags are not touched.

### Settings: the changes

A new group, **Review**, between Tracking and Features, with one full-width card,
**Review reasons** (`settings-review-reasons`). Nothing else in Settings moves.

- **Losses | Wins** switch at the top, in the Matchups switch's style. It opens on
  Losses, or on the side the Edit reasons link came from (`&side=win`).
- One row per reason of that side, alphabetical (the chips' order). Every reason has
  its own switches for losses and for wins: a reason offered on both sides is listed on
  both tabs, and each tab's switch changes only that side. Built-in reasons are listed
  on the sides the code gives them (Flood is never a win reason). Your own reasons are
  listed on both tabs, switched off on a side you never added them to.
  - the name;
  - a small **Built-in** or **Yours** tag, and **From your tags** on a reason the
    conversion made, until it is renamed or edited;
  - how many games of this side have it ("12 losses");
  - a **Shown** switch (`FeatureSwitch`) for this side only: off takes the chip off
    this side's games; the reason stays on the games that have it and keeps counting,
    as hidden reasons do today. Play sequencing can be shown on losses and hidden on
    wins;
  - **Rename**: an inline field with the same rules as a new reason (1 to 30 printable
    characters). A name that already exists, ignoring case, spaces and punctuation,
    merges the two after a confirmation: "Flood already exists. Move SUPERFLOOD's 1 loss
    to Flood?";
  - **Delete**: a confirmation with the count: "Removes Time Waster from 4 losses. 1 of
    them goes back to To review." Then **Undo** for 10 seconds. Deleting Flood or Mana
    screw also says "The tracker will stop suggesting it.";
- A filter over the list: **All / Hidden / From your tags**, so a player who converted
  40 tags can work through them.
- **+ Add a reason** at the foot (the chip row's own combobox rules): shown on the side
  it was added from and off on the other, as a reason added from a chip row is.
- Settings → Defaults → **Restore defaults** gets a "Review reasons" step: built-in
  reasons get their names back and are shown again on their sides, and deleted ones
  come back. Your own reasons and their switches stay. The dialog lists it under what goes back, with one line:
  "A deleted built-in reason comes back without the games it was removed from."

With nothing edited and no tags, the card lists the built-in reasons and the pages are
unchanged.

## How tags become reasons (once, at the update)

A database migration converts every `game_annotations.tags` value. It runs on the
tracker's database at launch, inside the migration's transaction, and again after a
backup merge (a backup from an older build can bring tags back).

For each game with tags, on its side (a loss or a win):

1. Split on commas, trim, drop empty ones (as `_clean_tags` does).
2. **A tag that matches a reason of that side** by `fold` (a built-in, as renamed, or one
   of the player's own) gives the game that reason. Matching just matches: "MANASCREW"
   is Mana screw, "flood" is Flood. "great game" is not Great win.
3. **Every other tag** becomes the player's own reason, grouped by `fold` across all
   games:
   - its name is the spelling used on the most games (on a tie, the oldest);
   - on each side it is **shown** when it is on 3 or more games of that side, and
     switched off otherwise, so one-off tags do not fill the chip row but still count
     in What repeats (a tag on 5 losses and 1 win is shown on losses, off on wins);
   - it is marked `origin = 'tags'`.
4. **What cannot become a reason goes into the game's note**, as a last line
   `Tags: a, b`, so the words are still there:
   - a tag on a draw or an unfinished game (those take no reasons);
   - a tag naming the other side's built-in reason (Flood on a win);
   - a tag over 30 characters (tags allowed 40);
   - tags past the 50 own-reason cap: the groups on the most games become reasons
     first, and the rest go to the notes.

   A note that would pass 4,000 characters keeps its tags column only, and the
   conversion reports it in the diagnostics log.
5. The `tags` column is **left as it was**, and the row gets `tags_moved_at`. From then
   on pages show reasons and never read `tags` where it is set, while an older build
   still sees the tags. A failed or mistaken conversion loses nothing, and the
   pre-update backup covers the rest.

`POST /api/game/annotation` then always keeps the stored tags (`keep_tags`), whatever a
page left open across the update sends.

On the maintainer's database: 24 groups on 32 games. Flood, Mana screw and MANASCREW
match built-in reasons; SBG, IzzetSlop and great game are shown; the rest are hidden.

## Storage

Migration 51 (Drafts holds 50; take the next free number). It is also added to the
schema baseline.

- `review_reasons` gets five columns:
  - `hidden_loss` / `hidden_win INTEGER NOT NULL DEFAULT 0`: the Shown switch of each
    side. The migration fills them from today's columns: `hidden` hides both; an own
    reason of side `loss` is off on wins, of side `win` off on losses. The old `hidden`
    and `side` columns stay and are kept in step for an older build (`hidden` when off
    on both sides; `side` the sides it is shown on, `loss` when neither);
  - `builtin TEXT UNIQUE`: the built-in reason a row edits, by its name in the code
    ("Flood"). NULL for your own reasons. A row exists only for a built-in reason the
    player changed, so a new built-in reason in a later release shows up on its own,
    and with no edits the code's lists are what is offered;
  - `deleted INTEGER NOT NULL DEFAULT 0`: a deleted built-in reason (an own reason's row
    is simply deleted);
  - `origin TEXT`: `tags` for a reason the conversion made, else NULL.
- `review_reason_renames (from_label TEXT PRIMARY KEY COLLATE NOCASE, to_label TEXT,
  created_at TEXT)`: every rename and merge (`to_label` the new name) and every delete
  (`to_label` NULL), with no chains (the `deck_name_renames` rule: A→B then B→C stores
  A→C). A backup merge maps the backup's picked reasons through it, so an old backup
  never brings back a renamed or deleted reason. It goes in `RESET_KEPT_TABLES` with
  `review_reasons`, and in `MERGE_SKIP_TABLES` (merged by `merge_review`, the local rule
  winning).
- `game_annotations` gets `tags_moved_at TEXT` (NULL: not converted yet).
- `game_reasons` keeps storing the reason's name. A rename rewrites its rows in one
  statement pair (`INSERT OR IGNORE` the new name, `DELETE` the old) under
  `WRITE_LOCK` + `BEGIN IMMEDIATE`, as every review write does.

The tracker's suggestion stays tied to the built-in reason, not its name:
`SUGGESTED_BY_STATUS` resolves Flood / Mana screw through `builtin` to the current
name, and to nothing when deleted. So does the caught-up message's Tilted and Unlucky
line, which is left out for a deleted one.

## Routes

- `GET /api/review/reasons`: `{ready, reasons: [{label, builtin, own, sides,
  hidden_loss, hidden_win, origin, losses, wins}], max_own, tags_converted}` (`sides`
  the tabs it is listed on). Counts are one grouped statement
  over `game_reasons` joined to the games' outcomes. Read-only, outside the response
  cache.
- `POST /api/review/reasons`, extended (local-origin JSON, 64 KB, 409 without the
  tables, 503 when busy, as now):
  - `{label, side, hidden}`: one side's Shown switch, built-in reasons included;
  - `{label, rename_to, merge?}`: 409 `exists` with the other reason's counts unless
    `merge: true`; 400 for a name that is a built-in reason of a side this one is not on;
  - `{label, delete: true}`: answers `{removed: {game_ids}}` for Undo;
  - `{label, restore: true, game_ids}`: Undo of a delete (puts the reason and its picks
    back, drops the rename row);

  Each write clears the response cache.
- `POST /api/review/reasons/from-tags` is removed with the block that used it. A page
  left open across the update gets 404 and reads again.
- `/api/review`: `older_tags` stays in the payload, always `[]`, until the next payload
  version. Game Detail's `reason_options` read the edited lists. `tags_with_reasons`
  readers (deck report, `/api/review` rows, the AI Coach's PLAYER'S NOTE) leave out
  tags where `tags_moved_at` is set. Games without tags give the same prompt and
  payload as before (the prompt snapshots must not change).

## Steps

1. **Storage and conversion** (`review_store.py`, a new `review_tags.py` for the
   conversion, `analytics.py` migration and baseline, `backup.merge_snapshot_into` calls
   the conversion after `merge_review`). Tests: every case in the conversion list above,
   idempotence (running twice changes nothing), a merge of an older backup with tags,
   the cap, a note at the length limit, an older build's reading (`tags` intact).
2. **Edits** (rename, merge, delete, restore, per-side Shown for every reason) and
   `GET /api/review/reasons`. Tests: a rename merging into a built-in, a delete then
   Undo, a backup merge through the renames table, the suggestion following a renamed
   Flood and stopping for a deleted one, `test_game_delete` still finding every table.
3. **Settings card** (`components/settings/ReviewReasons.tsx`, pure rules in
   `ui/src/review/reasonSettings.ts`), the Restore defaults step (`settings_api`,
   `RestoreDefaults.tsx` lists).
4. **Pages**: remove Tags from Your take (`YourTake.tsx`, `useGameNote.ts` stops sending
   tags), add Edit reasons to `ReasonChips`, the Review page's Manage reasons link and
   the conversion note, remove the older-tags block, do the wording sweep.
5. **Docs**: `docs/REVIEW.md` (reasons, editing, where tags went), AGENTS.md (the
   review invariant "older free-text tags are never changed, deleted or migrated on
   their own" is replaced by this conversion rule), README, CHANGELOG.
6. **Check** on a copy of a real database: conversion counts, `dashboard_payloads.py`
   dump before and after (only tag-bearing games may differ), the Settings card at 1366
   and 1440 px in both themes, every state screenshotted (empty, filtered, renaming,
   confirming a merge, confirming a delete, Undo).
