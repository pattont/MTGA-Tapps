# Review API

The [Review guide](REVIEW.md) explains the page, [win and loss reasons](REVIEW.md#the-reasons)
including Opponent Early Concede, and [bookmark states](REVIEW.md#bookmarks).
The implementation lives in `review.py` and `ui/src/review/reviewApi.ts`.

## Best-of-3 context

A Bo3 row may have `match` with `result` (stored match result or null),
`games` (ordered `number` and `outcome` pairs) and `review` (saved match
answer available). Apply the usual two-win fallback when the result is absent.
Game IDs and display names of the other players are absent from this summary.
The list, counts and review states still refer to individual games.

In `GET /api/game`, Bo3 games have `game.match_result` and each
`match_games` row includes `went_first`, `mulligans`, `player_life` and
`opponent_life`. Games after the first add `changes` (previous game) and
`from_first` (Game 1). Each is null if unavailable, otherwise `in` and `out`
arrays of `{name, quantity}`. Named constructed opponents also have
`opponent.matchup_group` for checking a saved plan's target.

## GET /api/review

Read losses by default. Pass `result=win` or `result=wins` for wins.
Filter by `deck`, `format` and either `days` or `since` and `until`.
Omitting dates selects all time. The opponent-color filter runs in the browser.
The response omits player identity fields. A note is editable text and can
contain names the player typed. Keep response dumps private.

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
| `quick_to_review` | int | Unreviewed quick concessions without pending bookmarks. |
| `nothing_to_learn` | int | Losses with the flag. |
| `with_reason` | int | Losses with at least one reason. |
| `reviewed_this_week` | int | Review activity in the last seven local calendar days for this deck and format, across all game dates. Zero without the tables. |
| `last_reviewed_at` | str \| null | Newest review mark over the deck/format filter, any date. |
| `oldest_unreviewed` | `{game_id, started_at}` \| null | |
| `strip` | `[{game_id, started_at, state}]` | Every loss, oldest first. `state`: `reason`, `nothing`, `note` (note, unmigrated tag or reviewed bookmark), `quick`, `to_review`. Pending bookmarks move otherwise unreviewed quick games into `to_review`. |
| `loss_games` | `[LossRow]` | Every loss, newest first. |
| `reasons` | `[Option]` | The built-in reasons of the side as the player left them, then custom reasons for that outcome (hidden ones included, marked). |
| `you_said` | `[{label, own, hidden} & Count]` | Each reason given on a loss of the period or the period before; most losses first. A label no longer on the list shows as own and hidden. |
| `tracker_saw` | object | Keys below. |
| `filter_options` | `{decks, formats}` | Same choices as the Overview. |
| `older_tags` | `[]` | Always empty since tags became reasons; kept for a page left open across the update. |
| `tags_converted` | `{shown: int, hidden: int}` | The custom reasons on this side made from tags and not renamed since; left out at zero. |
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
| `tags` | [str], remaining unmigrated tags with player names scrubbed. Picked reasons have their own field. |
| `reasons` | [str], in the offer list's order |
| `suggested` | [str], current visible label for Flood or Mana screw, or `[]` |
| `nothing_to_learn`, `reviewed`, `quick`, `after_two_losses` | bool |
| `state` | as in `strip` |
| `has_second_opinion` | bool: a saved game review exists, false while Settings → AI or Game review is off |
| `bookmarks` | int, all bookmarks if the table exists |
| `pending_bookmarks` | int, present only for positive pending counts |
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

## Wins

Wins retain the common keys, including `losses` and `loss_games`, with win
data. The response adds `result: "win"`, `toughest_matchup` and
`worth_a_look_count`. An unreviewed win counts when it has a pending bookmark
or its `worth_a_look` array includes `low_life`, `mulligan` or
`toughest_matchup`. Quick wins receive no automatic flags.
Suggestions are empty and `after_two_losses` is false.

The wins version of `tracker_saw` contains `beat_most`,
`opponent_conceded_by_turn_6`, `after_mulligan`, `won_at_low_life` and
play/draw splits with wins and win rates.

## Local edits

Use `POST /api/game/annotation` for notes and `POST /api/game/reasons` for
picks and Nothing to learn. Manage the catalog with GET and POST on
`/api/review/reasons`. Pass `side` (`loss` by default or `win`) for edits and
detail lookups. Undo uses the side saved with the token. Picks use the game's
outcome. Migration 54 makes names, switches, merges, deletes and rename rules
independent per outcome, including built-ins. Before migration the list is
read-only (`editable: false`, HTTP 409 on edits).

The list returns one row per outcome with a singleton `sides` array. The other
outcome's game count is zero. Use the outcome and label together to identify a
row. `own` counts custom entries across both lists. `max_own` applies separately
to each. Saving a note preserves stored tags. Legacy tags already converted
in migration 51 stay converted. Remaining tags convert after the split.

A replay bookmark or a live bookmark explicitly marked reviewed counts like
a note. Migration 53 tracks pending marks separately. Reviewed this week
uses the time of review for a live mark. See the
[bookmark contract](REPLAY_FORMAT.md#bookmarks) for anchors and editing.
