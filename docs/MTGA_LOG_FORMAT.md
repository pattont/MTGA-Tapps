# MTGA log format and tracker parsing

This reference describes the current parser, not a stable contract from
Arena. Real logs and focused regression fixtures take precedence over
schematic examples. Gameplay tracking needs **Detailed Logs (Plugin Support)**
enabled in Arena's Account options.

## Files and entry boundaries

- Windows: `%USERPROFILE%\AppData\LocalLow\Wizards Of The Coast\MTGA\Player.log`.
  `%APPDATA%` normally ends in `Roaming`; `LocalLow` is its sibling.
- macOS: `~/Library/Logs/Wizards Of The Coast/MTGA/Player.log`.
- Both tracker launchers accept `--log-path` for an explicit file.

Arena emits plain startup text, timestamped headers, JSON objects, and JSON
continued over several physical lines. A line is not necessarily an event.
`log_entry.py` groups complete entries; `log_json.py` extracts their JSON;
`event_router.py` classifies them and maintains parser-health counters.
`log_parser.py` emits the ordered game-state/client messages.

Arena writes local dates in different orders. For an ambiguous date,
`log_timestamp.py` checks the entry’s epoch timestamp in milliseconds, the
order learned from earlier entries, then which reading falls within the
last two weeks. The system locale is the last fallback. Storage uses ISO. Never assume a fixed US date order. The tracker polls the file and
retains a byte offset and checks file identity and size. It keeps partial UTF-8,
CRLF and multiline JSON across polls, releases a completed JSON entry at the
end of a poll, and resets on truncation or file replacement. A 16 MiB limit
bounds a malformed entry. Metadata lookups stop at the end of the entry being
processed, even if a later match is already on disk. Each game consumes its
own submitted deck. A Bo3 intermission can supply the next one.

## GRE state and actions

`greToClientEvent.greToClientMessages` carries GRE messages, including full
and differential game state, queued state messages, and UI messages.
Client-to-GRE actions are normalized by `client_actions.py`. Room and queue
metadata supply match grouping, format, seats, submitted decks and names;
GRE messages supply gameplay state and annotations.

A summarized GRE message omits object and annotation details. Library and
opponent zone counts can go stale until the next listing. Never derive hidden
card names from a count. The tracker counts a borrowed cast for the caster's
activity and keeps it out of the caster's deck evidence.

Important object fields:

| Field | Meaning |
| --- | --- |
| `instanceId` | In-game object identity; must be interpreted with snapshots and identity changes |
| `grpId` | Arena card/group ID; normal name lookup uses Arena's local card database |
| `ownerSeatId` / `controllerSeatId` | Ownership and current control, which can differ |
| `zoneId` | Numeric reference to an entry in the state's `zones` array |
| `objectSourceGrpId` | Source card group ID on some ability objects |

Zone **types** include `ZoneType_Hand`, `ZoneType_Library`,
`ZoneType_Battlefield`, `ZoneType_Graveyard`, `ZoneType_Exile`,
`ZoneType_Stack`, and `ZoneType_Command`. These strings are not fixed numeric
zone IDs. Resolve a zone through its current `zoneId`, type, and owner seat.
A battlefield snapshot alone does not establish whether a card was cast,
created as a token, returned, transformed or copied.

The tracker combines annotations and object/zone snapshots to track draws,
zone transfers, spells/abilities, combat, life, targets and turns. Focused
`tracker_event_*`, `tracker_zone_transfers.py`, `tracker_stack.py` and
`tracker_combat.py` helpers own those interpretations.

### Structured actions and combat

`GameplayEvent` carries the action, display text, explicit actor and optional
replay fact together. The action follows the controller, a life change follows
the affected seat, and deck membership follows ownership. A control change
moves a public permanent between controllers while preserving its owner.
A commander returning to command has its own line. Zero power or toughness
prints as 0. An absent stat still prints as a question mark.

Only confirmed blocks count. Object diffs and declarations share a recorder.
Each blocker–attacker pair gets a row, while one creature blocking twice
counts once within its combat. Link a lethal or deathtouch state-based death
to combat damage on the same root object in that combat. Count confirmed
turn starts even if the game ends before the player takes an action.

An outgoing concession allows up to two seconds for the final server packet.
A result can arrive immediately. The fallback result lookup requires matching
Arena game identity. A spell whose departure lacks a result reads
“Resolution unknown”. Keep explicit counters, fizzles and resolutions distinct.

An ability can finish with `ResolutionComplete` alone. Close a pending
ability once, even if a start and a completion both arrive. A modal choice
on a provisional spell follows its confirmed cast. Undo drops both together.

For a battlefield return Arena may send the departing card in limbo,
an `ObjectIdChanged` and a hand reveal proxy with no destination object.
Use the public departure for that move alone. Pair a proxy by owner,
destination zone and card ID within the message. Keep unrelated reveals.
Each arrival can count as a separate bounce of the same card. Returning
a card as payment for a pending spell stays out of that count.

A hand reveal can be private to the local player. Feed and replay use the
current `GameObjectType_RevealedCard` proxy and require the local seat in
its `viewers` list for private reveals. An old snapshot, a face-down object
or an ordinary private hand card cannot establish a reveal.

A `DisqualifiedEffect` can explain a missing life gain. Require a single
resolution around the annotation, a public source whose local rules forbid
all players gaining life, and a public spell with a single fixed “You gain
N life.” instruction. The explanation adds no life event. Other disqualified
effects stay in diagnostics.

## Seats, names and formats

Match-room `gameRoomInfo.gameRoomConfig.reservedPlayers` provides
`userId`/`systemSeatId` and can provide displayed names. The tracker accepts
`screenName`, `playerName`, `displayName` and their case variants through
`tracker_opening_deck.py`. **Opponent names do not require memory access.**
When metadata is absent, leave it unknown instead of inventing a name from
another seat or game.

Seats can change between games. A complete visible opening hand identifies
the local seat, correcting stale metadata; never assume the local player
is seat 1. Resolve opponent identity and the winner relative to that seat.

Queue information is normalized by `format_normalizer.py`. Re-resolve it
for every game. Match-room `eventId`, EventLanding context, and
the outgoing `EventSetDeckV3` event name identify the queue. Even for a new
identifier, keep the raw value and humanize it for
display. Incoming `EventSetDeckV2`, `DeckUpsert` event names, and deck format
attributes can describe an edited deck and remain hints. They must not override an authoritative queue.
Brawl's join event (`EventName: Brawl_Ladder`) therefore remains stronger
than the generic Historic Brawl deck attribute.

## Game results

`tracker_lifecycle.py` reads each GRE message in a batch, including terminal
messages after ordinary state diffs. Explicit terminal winners from game
results, `finalMatchResult` and intermission results override weaker hints.
Game-scoped results take precedence over match-scoped fallback results.

An `AnnotationType_LossOfGame` with a valid losing seat and reason can finish
the game even without a separate final result. `SBA_DrawEmptyLibrary` reports
decking; `SBA_Poisoned` reports poison. Resolve the winner relative to the local
seat, not life totals. Terminal `PendingLoss` statuses are fallback hints;
partial `PlayerStatus_InGame` updates do not identify a winner. Stale or
nonpositive life totals cannot reverse an identified winner. Without winner
evidence, positive-life endings remain Unknown.

A copied dashboard timeline contains rendered actions, not the raw terminal
payloads. Its last cast cannot establish the winner. Diagnose disputed outcomes
using Arena's original `Player.log` or `Player-prev.log`. Archived room results can
help confirm a match outcome, but the archive omits the GRE game states.

## Scry and card metadata

Scry annotations list card IDs in `affectedIds`; they do not put the seat
there. Resolve the ability controller from current or retained snapshots,
including an ability deleted in the same diff. When the observed destinations
do not account for all cards, the library row counts only observed choices
and both aggregate destination counts are NULL. Opponent replay arrays
remain empty.
Counts are available for both seats: scries, cards looked at, and cards placed
on top or bottom. `game_library_events` retains each event's source, seat and
destinations; player card names are recorded only when visible, and opponent
hidden cards stay unnamed. Migration 29 backfills counts from historical
events without inventing missing top/bottom choices. Surveil columns remain
NULL until a handler exists. The overlay's draw odds use library composition,
not the order of cards placed by a scry.

Arena's local `Raw_CardDatabase_*.mtga` resolves card names/types, colors,
rules text and mana costs. `grpId` is not automatically interchangeable with
a Scryfall identifier. See [Card database discovery](MTGA_INSTALL_DISCOVERY.md)
for log-header paths, overrides and missing-card behavior.

## Live Feed and saved Timeline

The tracker publishes buffered console lines, the live status snapshot and
the event rows in a message transaction. An insert failure prioritizes
printed history. Migration 56 adds optional capture counts on games and
live status. These distinguish missing Arena detail, incomplete input, retries,
dropped facts and storage errors. Live-only games explain their exclusion.
A game without counters has no known issue flag. Arena can still omit facts.

Game Detail keeps its printed timeline and returns extra public actions in
`timeline_details`. Live Feed requests `/api/live?details=1&since=<id>`.
Use the returned cursor even if no new action was displayed. The server
reads one snapshot and can advance across silent rows. It also re-sends
a small correction window. Merge by ID. A hidden tab refreshes on return.
After 600 rows the feed keeps the latest and links to saved history at game end.

Standard includes confirmed blocks, tokens, counters and attachments.
Highlights selects common plays and life changes. Detailed adds public
damage, power/toughness and shuffles and expands repeated actions. Search
and type filters can reach additional rows. Turn life and timing use the
whole available turn. Only faces known by the time of the action may be shown.

Migration 56 corrects combat roles and recovers defense and loss counts on
recorded v1–3 games with ending and usable combat evidence. Event IDs and
printed history stay in place. Readers exclude unsupported zeros for blocking
creatures, attackers lost and blockers lost. Older text-only games lack the
object evidence for this recovery.

## Persistence and regression fixtures

Completed tracked games produce structured tables for participants, turns,
events, hands, draws, decklists and stats. Raw payloads are privacy-scrubbed
by `log_sanitize.py`, compressed with `payload_codec.py`, and retained as a
30-day diagnostic archive. Use `payload_dump` to decode them. The archive
omits GRE gameplay messages. To investigate those, use the original Arena log
with a scratch database or a sanitized fixture. Unhandled-annotation diagnostics belong in the text log.
Collection memory export is a separate explicit action and does not feed
normal gameplay parsing.

Useful examples: `tests/test_log_entry.py`, `test_log_parser.py`,
`test_log_replay.py`, `test_scry_tracking.py`, and
`test_tracker_combat_winner.py`. Add minimal payload regressions for parser
or state-machine bugs. In particular, preserve stack LIFO order, stale-seat
correction, winner/concession handling, turn timing, and NULL-versus-zero
historical stats; the fuller invariant list is in [AGENTS.md](../AGENTS.md).
