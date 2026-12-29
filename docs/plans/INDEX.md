# Open work and research

Current features are documented in the [README](../../README.md) and technical
references. This folder holds only unfinished work and research that needs fresh
validation. Finished plans are removed (they stay in git history).

The maintainer runs `main` from source on macOS in daily play, so what is left on a built
feature is usually a check on Windows 11 and in an installed build.

| Detailed plan | Remaining work |
| --- | --- |
| [Gameplay capture](PARSER_FIXES.md) | [Offline integration passed](PARSER_STABILIZATION.md#local-integration-for-09). Run the [post-merge simulation](PARSER_STABILIZATION.md#post-merge-simulation-for-09) and verify macOS and Windows packages before publication. Keep [parallel validation](../PARSER_VALIDATION.md) for comparisons. |
| [Portable replays and coach feedback](PORTABLE_REPLAYS.md) | Proposed. Open one interactive game without adding it to history, return notes and bookmarks in a reviewed copy, then evaluate saving feedback on the original game. |
| [Deck and history features](DECK_AND_HISTORY.md) | First versions built, including Personal Meta. Remaining work includes affordability filters, card queries, more detailed version comparisons, source detection and backup notifications. |
| [Linux support](linux_implementation.md) | Discovery, controller, overlay, packaging and desktop validation. |
| [Install discovery](MTGA_INSTALL_DISCOVERY.md) | Editable overrides and evidence-driven platform fallbacks; [current behavior](../MTGA_INSTALL_DISCOVERY.md) is documented separately. |
| [Windows code signing](CODE_SIGNING.md) | Apply to SignPath Foundation's free open-source signing (application text and eligibility check in the plan; README's Code signing policy is published). After approval: sign the tracker and overlay executables and the setup in `release.yml`, and confirm on Windows that Inno's unpacked setup `.tmp` is signed and passes Smart App Control. |
| [Streaming](STREAMING.md) | Validate widgets in OBS, then evaluate two-PC streaming, chat, clips and a viewer extension. |
| [AI Coach: local models](SECOND_OPINION_LOCAL_MODELS.md) | Built ([current behavior](../AI_COACH.md)); hosted providers are in daily use on macOS. Left: run the guide's local-model checklist with Ollama and LM Studio on macOS and Windows, then adjust the default context, the timeouts, the reply caps and the local cut levels. |
| [Drafts](DRAFTS.md) | Planned. Public examples support starting log capture and overlay fixtures now. Validate timing and completeness by format with current Arena logs. Approve a mock before building the page. |
| [Limited build checklist](DRAFT_BUILD.md) | Start with an offline replay through the file reader. Includes split writes, 24 historical games, recovery, overlay and format validation. |
| [17Lands collaboration](17lands.md) | Contacted, awaiting reply. Reviewed both clients, log examples, full MSH Premier files, card mapping and upload privacy. |
| [Draft data in and out](DRAFT_DATA.md) | Public-file ratings and offline contribution tests can start independently. Automated curated ratings access and live contributions each await agreement. |
| [Raw log archive](RAW_LOG_ARCHIVE.md) | Keep each game's original Player.log entries, compressed and bounded (about 200 KB a game), so a future fix can re-derive a game exactly and a reported game can become a fixture. Retention default, opt-in vs default-on and the fate of `console_logs` are open. |
| [Flood impact](FLOOD_IMPACT.md) | Estimate whether extra lands hurt a game from what the player did (lands tapped, lands stuck in hand) and the deck's own history, never from printed card costs. Needs a hand review of real games first; may not ship if it doesn't hold up. |
| [AI Coach after 0.9](AI_COACH_FUTURE.md) | Explore follow-up questions with a per-question cost preview and recurring mistakes across saved reviews. Both are deferred. |
| [Daily play and draw percentages](PLAY_DRAW_SHARE.md) | Deferred until after 0.9. Show how often you started on the play or draw in Overview → Days and Live Scoreboard → Today. Leave the overlay unchanged for now. |

## Validation and follow-ups for shipped features

- [Dashboard performance](../PERFORMANCE.md) — Verify background backfill, search
  indexes, startup warm-up and refresh after a game on an installed build with
  a long history, particularly on Windows with its lower SQLite variable limit.
- [Opponent deck names](../DECK_NAMES.md) — Check matching and renames on Windows.
  Consider showing the evidence for a match, recognizing sideboarding and
  skipping an optional Deck AI request when a list already identifies the deck.
- [Opponent panel](../../overlay/README.md) — Measure CPU and memory with
  both windows on Windows 11. Check the public-card and previous-game views.
  Verify current tournament and platform guidance before expanding the information shown.
- [Sideboard guide](../SIDEBOARD_GUIDE.md) — Check the tab and the between-game
  overlay on Windows. Consider moving saved plans when a rename changes groups
  and listing all plans for a deck.
- [Review](../REVIEW.md) — Exercise the reason and bookmark upgrades on an
  older database copy and verify the desktop prompt and replay links on Windows.

## Smaller follow-ups

- **In-app updates:** Shipped in 0.7.5 ([release guide](../RELEASING.md#updates-and-user-data)).
  Not built: self-update for the portable Windows zip, a Linux hand-off and a
  beta channel.
- **Replay:** Consider an overlay entry point after a game and a bounded local
  cache of card-image bytes for offline playback. [Current behavior](../../README.md#replay-beta)
  and the [data contract](../REPLAY_FORMAT.md) are documented separately.
- **Deck Manager:** A persistent collection inside Arena, a guarded full-slot
  swap and automatic backups remain future work.
  Native removal must follow a verified local archive; interrupted operations
  must reconcile without repeating a write. The native proof of concept's results
  (`deck-manager/NATIVE_POC.md`, in git history, last in 8bd52b7) are evidence, not a release support claim. [Current behavior](../../README.md#deck-manager-beta) is in the README.
- **Backup and sync:** Scheduled local backups are in the [backup guide](../../README.md#backup--restore).
  Direct cloud APIs need a separate design only if sync-client folders prove insufficient.
- **Surveil:** Capture and display surveil choices with the same seat,
  visibility and destination rules as scry. Validate opponent scry attribution
  against more real logs. Until then, surveil columns remain NULL.
- **Format legality:** No legality cache or filter is implemented. Before
  building one, recheck the source and historical legality rules, avoid
  rewriting historical games from current banlists, and treat unknown Alchemy
  legality as unknown. The old bulk-data sizes and format assumptions were
  time-sensitive research, so they are not a current implementation spec.

The [release guide](../RELEASING.md) covers builds and publishing. The
[overlay guide](../../overlay/README.md) documents the shipped overlay.
