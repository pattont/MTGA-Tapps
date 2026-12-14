# Review page

Your losses, one at a time, and what keeps coming back. Stage 1 (storage and
backend) and stage 2 (the React page, Game Detail's reason chips, the nav
entry) are built, and so are the wins (below, "Wins") and replay bookmarks
(below); the reference is `docs/REVIEW.md`.

The approved mockup is the reference for what the page shows (kept outside the
repository because it holds real games). Leave out everything in it about
bookmarks: the Bookmarks tile, the Bookmarks section and its nav entry.

## Decisions

- **Reasons are one click from a fixed list.** Free-text tags almost never
  repeat, so a loss gets reasons from a list instead. Starters, a constant in
  `review_store.STARTER_REASONS`, in this order: Misplay, Missed lethal, Bad
  keep, Mana screw, Flood, Bad matchup, Unlucky, Tilted, Sideboarding.
  Sideboarding is offered only on best-of-three games (`bo3_only`; the server
  refuses it on a Bo1 game).
- **Own reasons.** Added once (1 to 30 printable characters, trimmed, spaces
  collapsed, at least one letter or digit), then offered on every loss after
  the starters, oldest first. Two labels are the same reason when they match
  once case, spaces and punctuation are set aside (`review_store.fold`:
  "Mana-Screw" is the starter Mana screw). At most 50. An own reason can be
  hidden (kept on its games, counted, no longer offered) and shown again;
  adding a hidden one again shows it.
- **A game has zero or more reasons**; picking and unpicking is one write each.
  A loss takes loss reasons, a win win reasons (see Wins), a draw none;
  unpicking works on any game.
- **Nothing to learn** is a per-game flag, not a reason. Picking a reason
  clears it; setting it leaves reasons alone.
- **Reviewed** = a reason, or the flag, or a note or a tag in
  `game_annotations`. Otherwise **to review**.
- **Quick concession** = a loss that ended by turn 1 (`total_turns <= 1`). It
  counts in the losses and in to review; the page folds the unreviewed ones
  into one row with "Mark as nothing to learn" (the bulk write).
- **The tracker suggests, never picks.** A loss whose Draw Status is Flood
  suggests Flood, Mana Screw suggests Mana screw (`suggested`).
- **Older tags are never changed.** The payload groups them for a one-click
  "Add as a reason" (below).
- **The period before** is the same number of calendar days ending the day
  before the period starts; none for all time or an open start.
- **By week** = 7-day buckets counted back from the period's last day: the
  newest bucket is the last 7 days, the oldest may be shorter (`weeks`).
- **Reviewed this week** = the last 7 calendar days (today and the 6 before),
  over losses of the page's deck and format filter at any date: a loss counts
  when a reason was picked, the flag set, its note or tags saved, or a bookmark made in that
  time.
- **A sitting** is a run of games each starting less than 60 minutes
  (`dashboard.SITTING_GAP_MINUTES`) after the previous one ended, the Days
  table's gap without its midnight break. It is the player's whole run: every
  decided or drawn game counts, whatever deck or format filter is on (games
  with no result are not in it). "After two losses in a row" = the two games
  before the loss in its sitting were both losses.
- **Conceded by turn 6** = "You conceded" (the older "You conceded/left the
  game" too) with `total_turns <= 6`. **After a mulligan** = one or more;
  `to_five_or_fewer` = two or more.
- **Flood / Mana screw / Land streak** follow the pages' Draw Status
  (`ui/src/drawStatus.ts`): Flood first, then Mana Screw, then a land streak
  that was neither. A flood game with a land streak counts as Flood only.
- **Lost to most** = the named constructed opponent deck (the shown name; not
  Brawl, limited or a colour label) with the most losses in the period, a tie
  to the one lost to most recently.

## Storage (migration 46 and the schema baseline)

- `game_reasons (game_id TEXT, reason TEXT COLLATE NOCASE, created_at TEXT,
  PRIMARY KEY (game_id, reason))`, index `idx_game_reasons_reason`.
  `RESET_TABLES`.
- `game_review_state (game_id TEXT PRIMARY KEY, nothing_to_learn INTEGER,
  updated_at TEXT)`; a row only while the flag is on. `RESET_TABLES`.
- `review_reasons (id INTEGER PRIMARY KEY, label TEXT COLLATE NOCASE UNIQUE,
  hidden INTEGER, created_at TEXT)`: the player's own. `RESET_KEPT_TABLES`.
- Times are local, `YYYY-MM-DDTHH:MM:SS`, like `games.started_at`.
- Migration 51 adds `review_reasons.hidden_loss` / `hidden_win` / `origin`,
  `review_builtin_reasons` and `review_reason_renames` (both kept by a reset).
- All five are in `backup.MERGE_SKIP_TABLES`; `review_edits.merge_review`
  merges the lists, then adds the backup's picked reasons (read through this
  database's rename rules) and flags of games this database holds.
- Rows of a deleted game stay behind and are never counted: readers join
  through `games`.
- The dashboard never migrates. Without the tables `/api/review` answers
  `ready: false` with every tracker figure filled, and every write answers 409.
  The analytics fingerprint folds the three tables in only when they exist.

## Routes

`GET /api/review?days=|since=&until=&deck=&format=` (`review.handle_get`,
through `cached_response`, today's date in the cache key; no period = all
time). A period with no losses answers zeros.

Writes: local-origin JSON only (403 otherwise), body at most 64 KB (400), 409
without the tables, 503 when the database is busy, `{"error": "..."}` on any
refusal. Each clears the response cache.

| Route and body | Answer (200) | Refusals |
| --- | --- | --- |
| `POST /api/game/reasons` `{game_id, reason, on: true}` | `{game_id, reasons: [str], nothing_to_learn: bool, reviewed: bool}` | 400 bad body, unknown label ("Add it first"), a draw or unfinished game, the other side's reason (a loss reason on a win, a win reason on a loss), Sideboarding on Bo1; 404 unknown game |
| `POST /api/game/reasons` `{game_id, reason, on: false}` | same | 400 bad body; 404 unknown game |
| `POST /api/game/reasons` `{game_id, nothing_to_learn: bool}` | same | 400 not a bool, `true` on a game that is neither a loss nor a win; 404 |
| `POST /api/game/reasons` `{game_ids: [str], nothing_to_learn: true}` (1 to 500) | `{updated: int, game_ids: [str]}` | 400 empty, over 500, `false`, any game neither a loss nor a win; 404 any unknown id (nothing written) |
| `POST /api/review/reasons` `{label, side?}` | `{reason: Option, created: bool, reasons: [Option]}` (the lists of `side`) | 400 bad label, a `side` other than `loss` / `win`, the other side's built-in reason, or 50 own reasons already; 409 when the list would change before migration 51 |
| `POST /api/review/reasons` `{label, hidden: bool, side?}` | same, `created: false`: that side's Shown switch, for any reason | 404 not a reason on that side; 409 before migration 51 |
| `POST /api/review/reasons` `{label, rename_to, merge?, side?}` | `{renamed: str, merged: bool, reasons}` | 400 bad name, games on a side the other reason is not listed on, a deleted built-in reason's name; 404; 409 `{error_code: "exists", target, losses, wins}` when another reason has the name and `merge` is not true |
| `POST /api/review/reasons` `{label, delete: true, side?}` | `{removed: {label, games, undo: token}, reasons}` | 404; 409 before migration 51 |
| `POST /api/review/reasons` `{undo: token}` | `{restored: {label, games}, reasons}` | 404 an unknown or expired token (60 s); 409 when a reason has the name again |
| `GET /api/review/reasons[?label=&side=]` | `{ready, editable, reasons: [Entry], own, max_own, max_label}`, with `label` also `detail: {label, losses, wins, back_to_review, suggested} \| null` | 404 no database |

Any of the `POST /api/review/reasons` forms with `list: true` also answers
`list`, the `GET`'s body. `Entry` = `{label, builtin: str|null, own, sides:
["loss"|"win"], hidden_loss, hidden_win, deleted, origin: "tags"|null,
bo3_only, suggested, losses, wins}`. Reference: `docs/REVIEW.md` (Editing the
reasons), `review_edits.py`. `POST /api/review/reasons/from-tags` is gone:
every older tag became a reason at the update (`review_tags.py`).

`GET /api/game?id=` gains, only when the tables exist (an older database's
payload is byte-identical): `reasons: [str]`, `reason_options: [Option &
{suggested: bool}]` (the win side's on a win, never suggested; the loss
side's on any other game), `nothing_to_learn: bool`.

## Payload contract (`GET /api/review`)

`Option` = `{label: str, own: bool, hidden: bool, bo3_only: bool}`, plus
`builtin: str` on a built-in reason the player renamed (its built-in name).
`hidden` is the Shown switch of the payload's side.
`Count` = `{count: int, before: int | null, by_week: [int]}` (`before` null
for all time; `by_week` aligned with `weeks`).

| Field | Type | Meaning |
| --- | --- | --- |
| `ready` | bool | The review tables exist. |
| `period` | `{days: int\|null, since: str\|null, until: str\|null, first: "YYYY-MM-DD"\|null, last: "YYYY-MM-DD", label: str, before: {first, last}\|null}` | `first` null for all time. `label`: "today", "the last N days", "all time", "until D", "D1 to D2". |
| `weeks` | `[{first, last}]` | Oldest first. For all time, from the oldest loss in view. |
| `losses`, `reviewed`, `to_review` | int | `to_review` includes quick concessions. |
| `quick_to_review` | int | Quick concessions not reviewed (the folded row). |
| `nothing_to_learn` | int | Losses with the flag. |
| `with_reason` | int | Losses with at least one reason. |
| `reviewed_this_week` | int | See Decisions. 0 without the tables. |
| `last_reviewed_at` | str \| null | Newest review mark over the deck/format filter, any date. |
| `oldest_unreviewed` | `{game_id, started_at}` \| null | |
| `strip` | `[{game_id, started_at, state}]` | Every loss, oldest first. `state`: `reason`, `nothing`, `note` (reviewed by a note or tag only), `quick`, `to_review`, in that order of precedence. |
| `loss_games` | `[LossRow]` | Every loss, newest first. |
| `reasons` | `[Option]` | The built-in reasons of the side as the player left them, then every own reason (hidden ones included, marked). |
| `you_said` | `[{label, own, hidden} & Count]` | Each reason given on a loss of the period or the period before; most losses first. A label no longer on the list shows as own and hidden. |
| `tracker_saw` | object | Keys below. |
| `older_tags` | `[]` | Always empty since tags became reasons; kept for a page left open across the update. |
| `tags_converted` | `{shown: int, hidden: int}` | The own reasons made from tags and not renamed since; left out at zero. |
| `notes_without_reason` | `[{game_id, started_at, note, deck, opponent_deck}]` | Losses in view with a note and no reason, newest first, at most 3. |

`LossRow` is the deck report's loss row (`coach_report._loss_rows`) plus the
review fields:

| Field | Type |
| --- | --- |
| `game_id`, `started_at` | str |
| `deck` | str (your deck; "(unknown)" when none) |
| `format_label` | str ("Standard Best-of-1 (Ranked)") |
| `game_number` | int \| null |
| `best_of` | int |
| `opponent_deck` | str \| null (shown name; opponents' player names taken out) |
| `colors` | str (WUBRG letters) |
| `went_first` | bool \| null |
| `mulligans` | int |
| `total_turns` | int \| null |
| `outcome_reason` | str ("You conceded", "You reached 0 life") |
| `player_life`, `opponent_life` | int \| null (final life) |
| `lands_seen`, `total_cards_seen` | int \| null |
| `expected_lands_seen` | float \| null |
| `flags` | [`flood` \| `screw` \| `land_streak`] (raw flags; use `suggested` and the Draw Status order for one verdict) |
| `note` | str, the player's note as stored (the page edits it) |
| `tags` | [str], tags as the deck report shows them (names taken out) |
| `reasons` | [str], in the offer list's order |
| `suggested` | [str], `["Flood"]`, `["Mana screw"]` or `[]` |
| `nothing_to_learn`, `reviewed`, `quick`, `after_two_losses` | bool |
| `state` | as in `strip` |
| `has_second_opinion` | bool: a saved game review exists, false while Settings → AI or Game review is off |
| `replay` | `{state: recorded \| reconstructed \| unavailable, reason: str \| null}`, as All Games rows carry it (`dashboard._replay_availability`, one set-based read) |
| `commanders`, `opponent_commanders` | [str], Brawl commander card names in stored order (either may be empty); both present only on a game where either seat has a commander, absent otherwise |

`tracker_saw`: `after_two_losses`, `conceded_by_turn_6`, `mana_screw`,
`flood`, `land_streak` are `Count`; `after_mulligan` is `Count` plus
`to_five_or_fewer: int` and `to_five_or_fewer_before: int|null`; `play` and
`draw` are `{games, losses, loss_rate: float|null, before: {games, losses,
loss_rate}|null}` over decided games; `lost_to_most` is null or `{opponent_deck,
colors, count, before, by_week}` (its page: `#/matchup/<opponent_deck>` with
the page's filters, `routes.matchupRouteHash`). A Brawl loss with the
opponent's commander known counts under its commander(s), joined " / "; when
that wins, `lost_to_most` adds `commander: true` (absent otherwise) and
`opponent_deck` is the joined names (no matchup page). The wins' `beat_most`
and `toughest_matchup` follow the same rule.

No display name of either player is anywhere in the payload.

### Example (made-up names, trimmed: two of seven losses, three strip marks, five of nine starters)

```json
{
  "ready": true,
  "period": {"days": 7, "since": null, "until": null, "first": "2026-11-26",
             "last": "2026-12-02", "label": "the last 7 days",
             "before": {"first": "2026-11-19", "last": "2026-11-25"}},
  "weeks": [{"first": "2026-11-26", "last": "2026-12-02"}],
  "losses": 7, "reviewed": 4, "to_review": 3, "quick_to_review": 1,
  "nothing_to_learn": 1, "with_reason": 1,
  "reviewed_this_week": 4, "last_reviewed_at": "2026-12-02T19:53:18",
  "oldest_unreviewed": {"game_id": "e1", "started_at": "2026-11-26T00:00:30"},
  "strip": [
    {"game_id": "e1", "started_at": "2026-11-26T00:00:30", "state": "to_review"},
    {"game_id": "b2", "started_at": "2026-11-28T10:00:00", "state": "note"},
    {"game_id": "b1", "started_at": "2026-12-01T10:00:00", "state": "quick"}
  ],
  "loss_games": [
    {"game_id": "a1", "started_at": "2026-12-02T18:00:00", "deck": "Golgari Midrange",
     "format_label": "Standard Best-of-1 (Ranked)", "game_number": 1, "best_of": 1,
     "opponent_deck": "Azorius Lifegain", "colors": "WU", "went_first": true,
     "mulligans": 0, "total_turns": 8, "outcome_reason": "You conceded",
     "player_life": 6, "opponent_life": 14, "lands_seen": 5, "total_cards_seen": 15,
     "expected_lands_seen": 5.9, "flags": [], "note": "", "tags": [],
     "reasons": ["Misplay", "Tilted"], "suggested": [], "nothing_to_learn": false,
     "state": "reason", "reviewed": true, "quick": false, "after_two_losses": false,
     "has_second_opinion": false, "replay": {"state": "recorded", "reason": null}},
    {"game_id": "b1", "started_at": "2026-12-01T10:00:00", "deck": "Golgari Midrange",
     "format_label": "Standard Best-of-1 (Ranked)", "game_number": 1, "best_of": 1,
     "opponent_deck": "Azorius Lifegain", "colors": "WU", "went_first": true,
     "mulligans": 0, "total_turns": 1, "outcome_reason": "You conceded",
     "player_life": 20, "opponent_life": 20, "lands_seen": 3, "total_cards_seen": 7,
     "expected_lands_seen": 2.9, "flags": [], "note": "", "tags": [], "reasons": [],
     "suggested": [], "nothing_to_learn": false, "state": "quick", "reviewed": false,
     "quick": true, "after_two_losses": false, "has_second_opinion": false,
     "replay": {"state": "reconstructed", "reason": null}}
  ],
  "reasons": [
    {"label": "Misplay", "own": false, "hidden": false, "bo3_only": false},
    {"label": "Mana screw", "own": false, "hidden": false, "bo3_only": false},
    {"label": "Flood", "own": false, "hidden": false, "bo3_only": false},
    {"label": "Sideboarding", "own": false, "hidden": false, "bo3_only": true},
    {"label": "Shuffler", "own": true, "hidden": false, "bo3_only": false}
  ],
  "you_said": [
    {"label": "Misplay", "own": false, "hidden": false, "count": 1, "before": 1, "by_week": [1]},
    {"label": "Tilted", "own": false, "hidden": false, "count": 1, "before": 0, "by_week": [1]}
  ],
  "tracker_saw": {
    "after_two_losses": {"count": 1, "before": 0, "by_week": [1]},
    "conceded_by_turn_6": {"count": 2, "before": 0, "by_week": [2]},
    "after_mulligan": {"count": 1, "before": 0, "by_week": [1],
                       "to_five_or_fewer": 1, "to_five_or_fewer_before": 0},
    "mana_screw": {"count": 0, "before": 0, "by_week": [0]},
    "flood": {"count": 0, "before": 0, "by_week": [0]},
    "land_streak": {"count": 0, "before": 0, "by_week": [0]},
    "play": {"games": 7, "losses": 6, "loss_rate": 85.7,
             "before": {"games": 3, "losses": 2, "loss_rate": 66.7}},
    "draw": {"games": 1, "losses": 1, "loss_rate": 100.0,
             "before": {"games": 0, "losses": 0, "loss_rate": null}},
    "lost_to_most": {"opponent_deck": "Mono-Red Aggro", "colors": "R",
                     "count": 4, "before": 1, "by_week": [4]}
  },
  "older_tags": [
    {"label": "Shuffler", "reason": "Shuffler",
     "tags": [{"tag": "Shuffler", "games": 1}, {"tag": "ShufflerScrewed", "games": 1}],
     "games": 2, "to_add": 2},
    {"label": "Mana screw", "reason": "Mana screw",
     "tags": [{"tag": "mana screw", "games": 1}], "games": 1, "to_add": 1}
  ],
  "notes_without_reason": [
    {"game_id": "a3", "started_at": "2026-12-02T18:30:00",
     "note": "Held the removal a turn too long.", "deck": "Golgari Midrange",
     "opponent_deck": "Mono-Red Aggro"}
  ]
}
```

### Older tags

Tags on losses only (wins are never offered), over every loss whatever the
filters (accepting applies to every loss too). Tags equal once folded share a
group; a tag goes under the shortest shorter tag it contains when that one
folds to at least 4 characters ("ShufflerScrewed" and "StupidShuffler" under
"Shuffler"; "SUPERFLOOD" under "flood"; a 3-letter tag is no parent). The
group's `label` is the reason its folded form names (`reason` set: a starter
or own reason, any hidden state) else its shortest spelling (`reason` null;
the page title-cases it for display and sends it as the label). A tag whose
losses all hold the group's reason is left out, and a group with no tag left
is not offered. `to_add` = losses of the group still lacking the reason.

### Deck report and AI prompts

A game's picked reasons follow its tags, without one a tag already says (by
`fold`), through `review_store.tags_with_reasons`: in the deck report's
`loss_games[].tags` (so the deck report PDF, the losses review prompt and its strip
show them), and in a game review prompt's `Tags:` line. They pass the same
name rule as the tags. With no reasons every payload and prompt is unchanged.

## Wins (built)

The owner reviews great wins too ("there were clutch moments in a game that
decided a win"). Same page, same card, same recap, Share and Replay.

- **The switch.** Losses | Wins at the top of the page beside Deck and Format;
  Losses by default. Address: `#/review?result=wins` (left out for losses),
  kept with the other filters and the period.
- **Win reasons** (`review_store.WIN_STARTER_REASONS`, in this order): Played
  well, Great win, Good matchup, Got lucky, Opponent misplayed, Opponent mana
  trouble, Sideboarding (Bo3 only). The tracker suggests none on a win: it
  cannot see the opponent's draws.
- **Own reasons have a side**: `review_reasons.side` (`loss`, `win`, `both`;
  migration 47 and the baseline, `TEXT NOT NULL DEFAULT 'loss'`, existing rows
  `loss`). A new one made from a win is `win`; adding from one side a label
  that exists on the other makes it `both`; a label that is the other side's
  starter is refused. Hide stays per reason (both sides). A merge keeps the
  local row; a label `loss` here and `win` in the backup (or the other way
  round) becomes `both`; a backup without the column holds loss reasons.
  Without the column (the dashboard never migrates) every own reason is a loss
  reason, the losses read exactly as before, a win offers the win starters
  alone, and adding an own reason from a win answers 409.
- **Wins are never owed.** No Left to review and no backlog wording on the Wins
  side: "N of M wins reviewed in <period>" over the same strip, and the tiles
  **Worth a look** (`worth_a_look_count`) and **Reviewed this week**.
- **Tabs:** Worth a look (the default when it has any, else All wins),
  Reviewed, All wins. Worth a look = unreviewed wins the tracker flags
  (`worth_a_look` not empty). Flags (`review._worth_a_look`, one rule; each a
  pill on the card): `low_life` "Won at N life" (final life 5 or less),
  `mulligan` "After a mulligan" (it stands in for the card's Mulligan badge),
  `toughest_matchup` "Against your toughest matchup" (the deck lost to most in
  the period by Lost to most's rule, with at least 3 losses). Quick wins (the
  opponent left by turn 1) are never flagged and fold into one row with "Mark
  as nothing to learn". Nothing flagged: "No wins flagged in <period>. All wins
  has every one."
- **What repeats:** You said over wins (per reason, the period before, by
  week). The tracker saw: Beat most (the deck beaten most, its matchup link),
  Opponent conceded by turn 6, After a mulligan, Won at 5 life or less, and
  the play / draw win rates. The change against before is shown in a neutral
  colour. No older tags on the Wins side.
- **Game Detail:** a win gets its win reasons and Nothing to learn in Notes &
  Tags; a draw none.

`GET /api/review?result=win` (also `wins`; the losses otherwise) answers the
same payload over the wins, with these differences: `result: "win"`;
`reasons` the win side's; each row (`coach_report._loss_rows(outcome="win")`,
the loss row's shape) adds `worth_a_look: ["low_life" | "mulligan" |
"toughest_matchup"]` and has `suggested: []`, `after_two_losses: false`;
`worth_a_look_count: int`; `toughest_matchup: {opponent_deck, colors, losses}
| null`; `older_tags: []`; `tracker_saw` = `{opponent_conceded_by_turn_6,
won_at_low_life: Count, after_mulligan: Count & {to_five_or_fewer,
to_five_or_fewer_before}, play, draw: {games, wins, win_rate, before},
beat_most: (Count & {opponent_deck, colors}) | null}`. The key `loss_games`
holds the wins; `losses`, `to_review` and the other counts count wins.
Without the parameter the payload is byte for byte what it was before
(checked with `scripts/dashboard_payloads.py` on a copy of a real database:
every losses and deck report dump identical; a win's Game Detail changes its
`reason_options` to the win side's, as intended). The dump adds
`review.wins-30`.

## Stage 2: what the page must do (built)

Built as listed, with three additions: the payload's `filter_options` (the
Deck and Format pickers), a note saved without `tags` keeping the stored tags
(the payload's tags have names taken out), and rows of The tracker saw that
filter All losses as You said rows filter Reviewed. The caught-up state keeps
the mockup's "Where you and the tracker agree" (Tilted against two losses in a
row, Unlucky against the land flags); its "Review older losses" button is
"Look at the last <longer period>", since the payload does not count older
losses.

- A `#/review` route and a nav entry (the sidebar: Back to dashboard and To
  review; Your losses and What repeats need no entry), with the Overview's Deck and Format filters and a
  7 days / 30 days / 90 days / All time switch (`days=`; default 30).
- Your losses: the big "N of M losses reviewed in <period.label>", the strip
  (`strip`, one mark per loss, coloured by `state`; `note` like `reason`),
  Left to review (`to_review`, "oldest from" `oldest_unreviewed`), Reviewed
  this week (`reviewed_this_week`, "last review" `last_reviewed_at`). No
  Bookmarks tile.
- To review / Reviewed / All losses tabs over `loss_games` (counts from
  `to_review`, `reviewed`, `losses`). Each card: opponent deck with colour
  pips, "Lost with <deck>", format, date, chips (play/draw, ending and turn,
  final life, lands seen against expected, "After two losses in a row"), the
  reason chips (`reasons` minus hidden, Sideboarding only when `best_of` is 3,
  a `suggested` chip marked, picked ones on), Add a note (the existing
  `POST /api/game/annotation`, which replaces note and tags together: send the
  game's tags back unchanged), + Your own reason, Nothing to learn, the Game
  details, Share and Replay pills (Replay is `ReplayLink` over `replay`, opened
  in a new tab), an "AI Coach" badge from `has_second_opinion`. Game
  details opens a recap over the page from `GET /api/game?id=`. Unreviewed
  quick concessions fold into one row with "Mark as nothing to learn" (the
  bulk write with their ids). "Showing N of M" with Show more.
- What repeats: You said (`you_said`, a row's click filters the Reviewed tab
  to losses with that reason; Before shows the difference with `before`; the
  bars are `by_week`), Marked nothing to learn (`nothing_to_learn`), Manage
  reasons (hide / show own reasons). With nothing picked: the empty state,
  `notes_without_reason` with the reason chips, and `older_tags` with "Add as
  a reason". The tracker saw: `tracker_saw` rows, Lost to most with its
  matchup link, play and draw loss rates with "the period before" line.
- After any write, read `/api/review` again (the response cache is cleared).
- Game Detail: reason chips and Nothing to learn from `reasons`,
  `reason_options`, `nothing_to_learn` when present (absent on an older
  database: show nothing), on losses (and, since Wins, on wins).
- Reset page (`ResetPage.tsx`): add the reasons and nothing-to-learn flags to
  what a reset deletes and "your own reasons" to what it keeps.
- Run the usual UI checks; check the page in Firefox and at about 800 px tall.

## Replay bookmarks (built)

Built: `replay_bookmarks` (migration 48; id, game, `event_id` + `step` as the
anchor, turn, elapsed seconds, note of at most 200 characters, created_at; at
most 50 a game), `replay_bookmarks.py` with `GET /api/replay-bookmarks` and
the add / note / remove writes, the backup merge (each moment found again by
its row's contents, since event ids are not kept) and the reset list. In the
replay: the Bookmark button and B, the note field, gold pins on the scrub bar,
previous / next and the list with Undo. Game Detail's Bookmarks in Notes &
Tags; the Review card's count pill and Game details' list. A bookmark reviews
a loss or a win as a note does. The anchor is `docs/REPLAY_FORMAT.md`'s
Bookmarks section. Checked with tests and, on a copy of a real database, in
headless Chrome (software WebGL) at 1440x900 and 1000x800 in both themes; not
checked in Firefox or on Windows.

## Checked

Tests in `tests/test_review.py` and the over-the-limit read in
`tests/test_scaling_tools.py`. On a copy of a real database (1,364 games, as of
2026-12-02) the last 30 days give the mockup's figures: 73 losses, 28 after
two losses in a row, 13 conceded by turn 6, 10 after a mulligan, 8 mana screw,
7 flood, 6 losses to the most-lost-to deck (2 before), lost 58% on the play
(32 of 55) and 55% on the draw (41 of 74). Land streak is 0, not the mockup's
4: all four of those losses were also Flood, and the pages' Draw Status counts
them as Flood only (the mockup counted the raw flag). Every existing payload
of `scripts/dashboard_payloads.py` is identical before and after on a database
without the tables; with them, only Game Detail gains its three fields. All
time on a 13,640-game scaled copy builds in about 1.6 s (the deck report's
loss rows, mostly the name rule, take most of it; the deck report pays the
same), the last 30 days in 34 ms.
