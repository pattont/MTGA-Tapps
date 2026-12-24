# Open work and research

Current features are documented in the [README](../../README.md) and technical
references. This folder holds only unfinished work and research that needs fresh
validation. Finished plans are removed (they stay in git history).

The maintainer runs `main` from source on macOS in daily play, so what is left on a built
feature is usually a check on Windows 11 and in an installed build.

| Detailed plan | Remaining work |
| --- | --- |
| [Deck and history features](DECK_AND_HISTORY.md) | First versions built. Remaining work includes affordability filters, card queries, more detailed version comparisons, season highlights, source detection and backup notifications. |
| [Linux support](linux_implementation.md) | Discovery, controller, overlay, packaging and desktop validation. |
| [Install discovery](MTGA_INSTALL_DISCOVERY.md) | Editable overrides and evidence-driven platform fallbacks; [current behavior](../MTGA_INSTALL_DISCOVERY.md) is documented separately. |
| [Windows code signing](CODE_SIGNING.md) | Apply to SignPath Foundation's free open-source signing (application text and eligibility check in the plan; README's Code signing policy is published). After approval: sign the tracker and overlay executables and the setup in `release.yml`, and confirm on Windows that Inno's unpacked setup `.tmp` is signed and passes Smart App Control. |
| [Opponent deck names and matchups](opponent_deck_research.md) | Built and in daily use on macOS ([current behavior](../DECK_NAMES.md)); the file is published daily to the public `MTGA-Tapps-DeckNames` repository and each release bundles that day's copy. Left: a check on Windows 11, and timing the Overview with rename rules on a scaled copy. |
| [Opponent panel](OPPONENT_PANEL.md) | Built and in daily use on macOS. Left: a check on Windows 11 with the second window's memory and CPU measured. Later: earlier games of a Bo3 and cards shown but not played. |
| [Streaming](STREAMING.md) | Phase 1, the Stream Kit (OBS browser-source widgets served by the dashboard), is built; it needs a live check in OBS during real games. Six more widgets (scorebug, game result, the opponent's cards, a flood/screw meter, an intermission card, deck stats) are built and need the same live check, with an event-run tracker, session goals and Brawl commanders logged for later. Planned after it: a local Twitch chat bot with a static shareable deck page, vertical clip export from replays, and a Twitch panel extension only if streamers ask for one. |
| [Scaling to large histories](SCALING_LARGE_HISTORIES.md) | Built, needs a live check on Windows (Steps 0 to 3 passed one on macOS): past 32,766 games the Overview and All Games failed on Windows (now fixed); filtered views cost what they show; each finished game's draw quality, colours and land counts are stored once (`game_derived`) and filled for older games by a background pass; the card page finds rows by name and search answers from a per-name summary. On a 38,000-game copy the Overview went from 9.1 s to 0.62 s (its statements run side by side in a long history; a trend range no longer rebuilds it, and it is built at launch), All Games from 5.1 s to 0.7 s, a deck page from 4.8 s to 0.4 s, a card page from 2.0 s to 0.3 s, with identical payloads. On macOS the app was being napped (every page about five times slower inside the app than measured); it now opts out (confirmed after a restart: 128 ms in the app against 123 ms in a terminal). A 37,000-game backup merge went from 8 minutes to 34 s. Slow pages asked for lately are rebuilt in the background when a game ends and sent at once past their TTL, so on that copy the Overview opens in 14 ms after a game instead of 5 s. Left: the Windows check and a run of the last step (Step 8) in the real app. Decided to leave: All Games' 22 MB and the event log's growth. |
| [Sideboard guide](sideboard_guide_design.md) | Built and in daily use on macOS ([current behavior](../SIDEBOARD_GUIDE.md)). Left: a check on Windows 11 of the tab and of the overlay between Bo3 games. |
| [AI Coach: local models](SECOND_OPINION_LOCAL_MODELS.md) | Built ([current behavior](../AI_COACH.md)); hosted providers are in daily use on macOS. Left: run the guide's local-model checklist with Ollama and LM Studio on macOS and Windows, then adjust the default context, the timeouts, the reply caps and the local cut levels. |
| [AI Coach after 0.9](AI_COACH_FUTURE.md) | Explore follow-up questions with a per-question cost preview and recurring mistakes across saved reviews. Both are deferred. |
| [Review page](REVIEW_PAGE.md) | Built and in daily use on macOS, replay bookmarks included ([current behavior](../REVIEW.md)); the plan stays as the `/api/review` payload contract. Every reason is now editable in Settings and the old tags became reasons (migration 51). Left: a check on Windows 11, and one launch of the tracker on a real database to run that migration. |
| [Drafts](DRAFTS.md) | Planned, nothing built: a Drafts section with every limited run (each pack shown and card taken, or the Sealed pool), the deck built from it and its games; the games stay in every other page. Capture beside the Deck Manager's deck capture, a catch-up from Arena's two log files at launch, tables for runs, packs, picks, pools and match links (migration 50), `GET /api/drafts` and `GET /api/draft`, and the `#/drafts` page. First needed: real draft logs, since none exists on the development Mac and the line shapes are unverified (Stage 0), and an approved mock before any page code. |
| [17Lands collaboration](17lands.md) | Notes only, nobody contacted: what their public pages say about a Mac client, reading their numbers and uploading to them, what is not verified, and what to ask. Depends on Drafts. |
| [Draft data in and out](DRAFT_DATA.md) | Planned, nothing built, nothing agreed with 17Lands. In: card ratings on the Drafts page from a small file the Mac Studio builds daily from 17Lands' public data sets (CC BY 4.0, credit shown), so no player's app contacts 17Lands. Out: an off-by-default switch that runs 17Lands' own open-source uploader with the player's token. First needed: the maintainer writes to 17Lands (five questions in the plan); Out waits on their yes, the ratings builder can start now, and the page parts wait on [Drafts](DRAFTS.md). |
| [Raw log archive](RAW_LOG_ARCHIVE.md) | Keep each game's original Player.log entries, compressed and bounded (about 200 KB a game), so a future fix can re-derive a game exactly and a reported game can become a fixture. Retention default, opt-in vs default-on and the fate of `console_logs` are open. |
| [Flood impact](FLOOD_IMPACT.md) | Estimate whether extra lands hurt a game from what the player did (lands tapped, lands stuck in hand) and the deck's own history, never from printed card costs. Needs a hand review of real games first; may not ship if it doesn't hold up. |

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
