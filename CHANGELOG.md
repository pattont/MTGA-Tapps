# Changelog

## Unreleased

### Habits & Schedule

- The Overview now highlights your best day, busiest time and biggest win-rate dip after the first four games when there’s enough history.
- Each weekday shares one compact row with its **Play Schedule**. Switch between win rates and game counts, hover or focus a time slot to see its record, or select it to open its games.
- Compare win rates by game number or minutes already played. **Tables** brings back the three sortable breakdowns. The dashboard remembers your choice in this browser.

### Live Scoreboard

- **Today** folds into a compact record during play. Expand it for the full breakdown. Between games, the full record and **Today's Games** move above the last opponent's cards.
- **Opponent's Cards** shows hand, library and graveyard counts, total graveyard mana value and color-coded card names. New plays light up briefly. In Best-of-3, check earlier games while the counts stay live. Revealed cards appear separately from plays.
- **Today's Games** shows saved opponent deck names and mana symbols, including your corrections. The result, turns, duration, review and replay controls now share one bar.
- The clocks show seconds. **Jump to latest** counts new events while you scroll back, and the feed follows late results when you're caught up. The page refreshes less often between games.

### Sharing

- **Stream Kit → Game result** links to **Post-game review** for recording reasons and notes in the desktop app. The OBS widget keeps those entries off the result card.
- In **Share → PDF**, the solid purple **Download PDF** button sits below the report preview.
- **Share → PDF** defaults to **Whole match** for Best-of-3 matches with at least two recorded games. Choose **This game** to export only the game you opened.
- Choose the tabs in **Settings → Sharing → Share options**. X, Bluesky, Instagram and YouTube start on. Threads starts off. Your social tabs come first, followed by YouTube for games and PDF for every report. Choices stay in this browser.
- Share game clips and deck pictures on Bluesky, Instagram and Threads. **Export clip** opens the replay with start and end controls. Copy an Instagram caption or open a Bluesky or Threads draft, then add the file and publish it yourself.

### AI Coach

- In **Sideboard guide → Your plan**, saved AI notes open with all advice in bullets and pills for play, draw and cards to watch for. Matching swaps appear once. **Show less** switches to key points. The cost estimate, optional saved note checkbox and **What is sent** now share a compact footer. The **What you boarded** table lines up with its heading.
- **Show in timeline** gives the highlighted turn more space around its events and keeps the header inside the rounded outline.
- Saved Best-of-3 reviews now group decisions and sideboarding by game. Each tab uses the single-game cards with turn numbers, art, assessment badges, evidence and replay links. Match takeaways and swap counts are easier to scan, and **Why these swaps?** opens the reasons behind each card choice.
- **Review options** shows what the Coach will receive. Set matchup history, notes and reasons, and bookmark sharing in one place. Both views open with example questions collapsed, and the log buttons stay visible while estimates update.
- Best-of-3 reviews now start with **Full log**. Choose **Shorter log** to save tokens and compare estimated costs before sending. Example questions and matchup details expand on demand.
- **Entire match** is the default Coach view for a completed Best-of-3. Check the price and preview all games in one request, or choose **This game**. The saved match answer is available from every game and in the whole-match PDF.
- Review your swaps and cuts, then compare next-time suggestions on the play and draw using your deck's history against that archetype. You choose whether to save a plan or replace existing swaps in the Sideboard Guide.

- Game reviews now keep caveats and omitted moments under **Review notes**. Reviews without key moments show all takeaways directly. The game PDF also skips empty sections and repeated warnings.
- Ask a question separately from your saved note. Pick a starting question or focus on bookmarked turns. Including notes, reasons or bookmark text is optional. Check **What is sent** before asking. If the prompt or provider changes after the estimate, Coach asks you to refresh.
- Game reviews combine the printed timeline with recorded replay events, including which card moved and when a different copy was cast. See the answer, coverage, decision links and first takeaway up front. Expand a moment for supporting events, alternatives and tradeoffs. Replay links can jump straight to a matching event.
- Compare recent losses with recent wins across all history, the current page filters or the newest registered main deck. Each comparison shows how many games have the relevant data. Quick games and games without supporting records are excluded from patterns.
- Sideboard suggestions can include separate play and draw swaps. See the sample size, quantities that changed and any rejected cards. Edit an outdated, incomplete or unbalanced plan before saving.

### Gameplay capture, Live Feed and Timeline

- Discards, sacrifices, exiles and returns during resolution no longer appear as casting costs. Forced sacrifices count toward removal again.
- Starting during the opening hand or first turn can recover the current game from Player.log. If the opening is missing, the tracker waits for the next game.

- When a temporary control effect ends, the feed and replay show the permanent returning to its controller as soon as Arena confirms the change.
- Targeted triggers appear on the stack before responses, including when you choose a mode before choosing targets.
- After a concession, the feed keeps final draws and resolutions Arena reports before the result. Spells and abilities still on the stack stay pending in replay.
- When Arena skips an update and a card leaves an apparently empty hand, replay marks its arrival as inferred. Draw statistics stay unchanged.

- Cancelling a spell and casting it later keeps the actual cast on its correct turn, even if Arena reuses the first attempt’s ID for another card.
- Abilities that disappear before reaching the stack no longer appear as unresolved triggers in replays.
- Parser Validation recognizes a concession before either player receives a hand when Arena confirms the sequence.

- The feed shows a permanent returning to hand even when Arena uses an unfamiliar category. When the revealed face changes, both names appear on one line.
- New replays follow temporary copies, animated lands, ability changes and mana payments from public sources. A confirmed cast from exile can reconnect across a missing Arena update. Replay marks the inferred step.
- Parser Validation compares submitted sideboards, checks public changes and returns by turn, and flags replay inconsistencies.

- Replay keeps abilities when their descriptions are unavailable and shows both player and card targets as they are submitted. Starting to resolve an ability no longer counts as completing it.
- Live Feed links a newly observed card from its own event. Later reveals leave earlier hidden targets anonymous. Detailed view can show unfamiliar moves by origin and destination.
- The feed names public cards returned to hand and counts repeat returns correctly. A matching hand reveal no longer appears as a second action.
- Replay now shows cards Arena explicitly revealed to you, including hand reveals marked private to your seat.
- Summarized actions no longer create life payments or sacrifices from printed card text. Land destruction statistics identify the two-turn window used for subsequent land drops.
- Chosen modes appear after the confirmed spell. Undoing the cast also drops its choices.

- The feed counts a spell again when it is returned and recast. Cancelled attempts and resolving spell copies no longer count as extra casts. Replay can show a public cast attempt at concession without counting it as a play for either player.
- Spells exiled from the stack show **Exiled** in replay and video. The feed keeps the exile line without a later “Resolution unknown”.
- Replays keep the correct hand size after multiple mulligans, including a free first mulligan in Brawl.
- Fixed a “Too many open files” error that could stop the Live Feed and parser comparison from loading while waiting for a game.
- Developers can run [Parser Validation](docs/PARSER_VALIDATION.md) alongside the normal tracker. It compares each new game against the existing history and Arena log in an isolated test dashboard.
- See who blocked whom, who dealt damage and which creatures died in combat. The tracker also records opponent scries, commander returns, changes of control and turns that end before anyone acts.
- The tracker waits for incomplete log entries, keeps adjacent matches separate and flags missing detail. Unconfirmed stack exits read “Resolution unknown”.
- Live Feed and Timeline keep the turn's life totals while filtering. Choose Highlights, Standard or Detailed, or expand a group to see each action. Returning to a hidden tab refreshes the game and scoreboard together.
- Recorded replays supply historical combat corrections where the evidence survives. Older games with insufficient evidence show a dash for unsupported zeros.

### Feedback

- **Stream Kit** now sits next to **Settings** in the top bar.
- Choose **Feedback** to the left of Stream Kit or **Send feedback** in the desktop menu. Open a public GitHub bug report with the tracker version, operating system and page already filled in, or email questions and ideas with the subject `[Tapps Tracker] Feedback` followed by the page name. You can copy the email address and star the project on GitHub. No logs or game data are attached.

### Dashboard performance

- The Overview loads less JavaScript up front and skips downloading and redrawing unchanged results on refresh.
- Review, All Games and deck reports open faster on long histories with missing decklists. Game Detail and the Live Feed look up card links from the events on screen.

### Live bookmarks, post-game review and Personal Meta

- **Add loss reason** and **Add win reason** keep you in Review, Game Detail or Replay. Wins and losses now have separate lists, each with room for 50 custom reasons. You can use the same name on both and edit, hide, merge or delete it on just one list. Existing picks stay on their games.
- Post-game review highlights **play** in teal and **draw** in purple. **You** and **Opponent** follow the sleeve colors you choose in Replay.

- In **Settings → Review reasons**, the Merge dropdown now matches the buttons’ height and gives the selected reason and placeholder room on both sides.

- On the Live Scoreboard, **Review game** beside **Watch replay** reopens the last win or loss. The deck-type dropdown stays inside the review window. The scoreboard shows the saved opponent deck and colors, and Today lists **Our Decks**.

- In a Best-of-3, review earlier games from the same match in the post-game popup. Switch between wins and losses, then choose **Save all** to save the reasons and notes for each game.
- Minimize a Best-of-3 review during sideboarding to keep a small **Resume review** button at the bottom center of the screen. The next result reopens the review on the latest game with earlier drafts intact. Tabs show **Win** in green and **Loss** in red.

- **Post-game review** opens a Victory or Defeat window after each recorded win or loss. See your full Arena deck name, the opponent's deck and both decks' mana symbols. Correct the opponent's deck type and colors for this constructed match, pick reasons and add a note. Save any of these together or skip the prompt. Turn it off in **Settings → Review**. It works with the overlay off.
- The expanded review window centers over Arena and hides when you return to the menu or start another game. On macOS it uses the same window level as the in-game panels to stay above full-screen Arena and rechecks the display after opening. Use **Resume game review** in the tracker menu to finish a draft. The yellow pencil edits the opponent's deck. **Opponent Early Concede** is now available as a win reason.
- **Bookmark a live play** with the overlay button, Alt+Shift+B (Option+Shift+B on Mac) or **Bookmark now** beside the Live Feed filters on the Live Scoreboard. Open the bookmark count to see saved moments. The confirmation offers **Undo** for two seconds. Remove a bookmark later from the scoreboard, Review → Game details, Game Detail or Replay. Live bookmarks stay **To review** until you mark them reviewed.
- **Matchups → Personal Meta** compares your record, win rate and share of games against each archetype with the previous period. Expand a row to see your decks’ records alongside opponent decks grouped by queue.
- **Unnamed decks** open a list of games with the colors and cards you saw. Name a match directly from Decks or Personal Meta.
- **Matchup details** show a separate record and color symbols for each variant. Select a variant to see its games.
- **Overview → Matchups** uses shorter highlights and puts filters beside the tabs when space allows. Extra data for the selected tab loads as you approach Matchups, including when you return to a saved tab. On narrow screens, expanded navigation sits above the deck page so its matchup filters have room.
- **Personal Meta** compares current field shares with slim gold bars on one scale. Weekly trends stay in the highlights for rising, falling and trouble matchups. Open your best deck’s matchup or check your Best-of-3 sideboard plans for the current period.
- **Colors** adds highlights, color filters, deck comparisons and expandable archetypes. Click a cell to see the games for that deck and color combination with your page filters.
- **People** searches every opponent in view. See repeat encounters, recent match results and the last known constructed deck.
- **Overview → Matchups → Decks** adds card art, field share and recent results to the highlights. Filter rows by sample size or choose up to seven decks to compare. A deck cell opens that pairing. Its sideboard icon opens the guide and shows whether a plan is saved, the list changed or you played Best-of-3 without a plan.
- **Matchup Overview** shows opponent artwork and card frequencies from the first game, average turns, mulligans and play/draw records. Compare results before and after sideboarding, preview a saved plan for your deck and expand a Best-of-3 match to open individual games and replays.
- Fixed a split in matchup records when Deck AI named the same opponent differently after sideboarding. Constructed Best-of-3 matches now share the first available Deck AI name, including past matches. Manual corrections and deck list or rule matches still take priority.

### Decks, games and backups

- **Review → What repeats** shows 10 reasons at a time under **You said**. Use the arrows or **Show all** without losing your game filter. Merged reasons count each game once under the surviving name, including in previous weeks.
- Hybrid mana costs no longer add both colors to an opponent’s deck. For example, Skyward Spider can be cast with two white mana, so it no longer turns a white deck blue on the scoreboard, in replays or in game history. Live guesses from past games now follow the colors shown so far. Commander identities stay the same.

- After a crash, Tapps Tracker backs up the database and clears unfinished games at the next launch. **Database health** also flags interrupted games. Completed games in the same Best-of-3 match stay in your record.
- **Deck Manager** and **Deck Finder** reuse local card data and one verified Arena refresh after creating a deck. The dashboard receives completion as soon as a waiting request wakes, skips unchanged deck tiles and pauses checks in hidden tabs.
- **Back up changes** saves new and changed Arena decks and skips matching exact copies. **Find duplicates** can spot identical lists under different names, similar lists and repeated names. **Compare revisions** shows how one saved deck changed over time.
- Trying to add a saved deck already in Arena keeps the existing backup intact. If the deck changes during final verification, Deck Manager asks you to reconcile it.

- **Search settings** in the top bar finds controls by name or keyword. Choose a result to expand its section and highlight the setting.
- **Deck Manager → Clean up** lists inactive decks by last play date or name. Both the list and confirmation show **Local** or **Arena**. Uncheck any you want to keep before confirming. Arena shows how many slots you’ll free and keeps local backups by default. You can turn backups off and confirm permanent deletion from Arena. Saved Locally moves selected decks to recoverable Trash.
- **Deck Manager** fits more decks per row and shows Played first. Brawl tiles use commander artwork with a hover preview. Open a deck to see the full commander card beside the list.
- **Deck Info** now uses notes alone. Hover over a deck to read them or find them with search. Existing tags remain in storage. Deck Manager asks before you leave unsaved notes behind, including when you press Escape or change revisions. Save and continue, discard the changes, or keep editing.
- **Deck Manager** help now explains how to keep decks beyond Arena’s slot limit and bring them back. After a rescan, filter by **Changed in Arena** to find decks with a newer edit than their saved backup.
- Backing up an Arena deck again or moving it to a collection now brings a previously trashed copy back to **Saved Locally**. Reopening a deck waits for the latest revision before offering Copy or Restore.
- **Deck Overview** replaces Combat Profile. The win rate trend and matchups are near the top of the deck page, and the deck list follows Combat & Resources. The sidebar highlights the current section even when the deck loads after the sidebar.
- In **AI Coach on your losses**, each Next steps number lines up with the first line of its advice. Game cards stay readable when you highlight a pattern, and the summary uses the available width.
- Dashboard tables use consistent header and row spacing. All three **Habits & Schedule** tables now have the same inset from the panel edges. The two **Land Availability** tables stay aligned even when you select **Custom sources**.
- Section headings and descriptions align with their tables. The Replay list starts at the same height as All Games and All Decks, with more space around its filters and teal highlights for hover and keyboard focus.
- **Constructed Ranked** on the Overview uses more compact stat cards with equal spacing below the lifetime and season rows.
- Damage averages and deck profiles use only games with reliable damage records. The dashboard and Deck Report show a dash for missing damage. Older games still count toward your record, life totals and combat activity.
- **Mulligans** on the deck page shows which cards you put on the bottom most often after keeping a hand. See the top three or expand the full list.
- Game Detail skips rebuilding an unchanged timeline when mana costs load or you edit a note.
- The BO3 match summary now matches the text size of the game details above it. Long opponent names wrap within the summary.
- Game notes and reasons now use **Review** purple in Game Detail, Review, Replay and the desktop post-game window. A purple pencil marks **Review** and blue sparkles mark **AI Coach**. **Coach & Review** uses the same sidebar highlight as other game sections.
- In **AI Coach**, select an **Example question** to edit it before asking. Each example asks the coach to judge a decision using the information available at that point. The question and note use the same font, with blue highlights for the coach and purple for your note.
- Game Detail now shows the opponent colors you saved in the post-game window or on the game page. Reopening the pencil keeps your color selection when the deck name identifies the colors.
- **Review** filters, tabs, progress marks, selected games and **Game details** match the purple sidebar tile. In **The tracker saw**, the heading and bars are purple. Deck names and row labels keep their usual text color when you hover or select them. The “Your tags are now reasons” notice uses the same purple and centers its text vertically beside the close button. In Settings, the **From your tags** badge stays gold.
- Timeline and Live Feed filters use the same thin gold border as the top search field.
- Replay buttons use a teal outline across the dashboard, including Recent Games. A dashed outline marks games reconstructed from the log.
- **Deck Finder** opens the newest dated deck first. Undated lists such as Untapped keep their ranking. Moxfield’s All creators list includes recent decks from every configured profile before applying the result limit.
- **Deck Finder** puts the creator’s name in the heading once. All seven sites show larger deck titles with room for format and notes underneath. Dates stay on the right, and event and archetype lists use the full width until you open a deck. TCGplayer highlights only the selected section.
- **Check crafting cost** in Deck Finder lets you start a collection scan and keep browsing with progress and elapsed time visible. Afterward, **Wild Cards** shows the last scan and how many wildcards you need and have by rarity. Expand it to rescan or see missing cards. Hide the calculator in Settings → Features → Deck Finder Creators. The switch saves immediately in this browser.
- **Deck Finder** and **Export collection** in Settings now scan Arena faster. Settings warns you when the export leaves out entries the tracker couldn’t identify.
- **All Games** and **All Decks** show more rows on screen with a shorter header. Advanced search lines up with the filters on both sides.
- **All Games → Advanced search** combines game facts and names. Bookmark a search or export its results with Games Report.
- **Decklist Changes** shows records, win rates and card changes in one table. Use **Compare Versions** to compare each list with the previous one or with a version you choose.
- **Land Availability** on each deck page shows recorded results alongside the odds of drawing enough lands on the play and draw. Compare up to two more or fewer lands, or choose Custom sources for a specific color.
- **Automatic backups** in Settings can save a verified archive daily or weekly while the desktop app runs. Choose to keep 7, 14 or 30. The schedule starts off.

### In-game overlay

- **Settings** stays usable if the tracker can't check the overlay. Only the overlay card shows **Status unavailable**.
- With **`--no-gui`**, an overlay started from Settings now connects to the dashboard's actual port, including a fallback port. Thanks to [@sabbg](https://github.com/sabbg) for both fixes ([#71](https://github.com/pattont/MTGA-Tapps/issues/71)).
- Saved AI suggestions in the sideboard popup now open as up to four key points. Play, Draw and Watch have separate labels. **Show all** reveals the remaining advice.
- **Sideboard popup (Bo3)** opens when you enter sideboarding with a saved matchup plan or previous swaps. Drag the header or minimize it until you need it. It closes on submission or match exit. An open post-game review minimizes and keeps your draft. Turn the popup off in the overlay’s gear menu.
- The overlay and Stream Kit now explain what ≤ means when the tracker can’t account for every card in your library.

- Revealed opponent cards now use a single row with mana symbols beside the name.
- Fixed stale deck and sideboard counts after same-size swaps. Drawing a card bottomed during a mulligan no longer triggers a false ≤ warning when Arena reports the bottom at the start of turn one.

- The bookmark icon is larger on both rails, Bar and Minimal. The bars also have a larger click target.

- Turn off **Show bookmark icon** in the overlay settings to hide the button
  across all styles. The bookmark shortcut and Undo still work.

- Minimal now uses the same text size for deck names, draw status, rank,
  percentages and card counts.

- In Best-of-3, open Game 1 or Game 2 to review what your opponent played
  or revealed earlier in the match. In Stream Kit’s **What they’re on**,
  use OBS Interact to choose which game viewers see. Tabs appear only when
  an earlier game has cards to show. Each view has its own history switch.
- The opponent panel and Stream Kit show the card count and total mana
  value together under Graveyard.
- The opponent rail spaces its rows evenly. Hovering a card in a short
  opponent list now shows a larger image without the extra frame.

- The opponent panel keeps card names colored by type and drops the category
  headings. Hovering shows just the card image.
- The opponent rail starts with Library, Lands, Hand and Graveyard. Bar and
  Minimal start with Deck, Opponent, Turn and Land. Settings shows the new
  layouts and explains how to customize each rail.

- Expanding the deck rail keeps your current rank visible in ranked games,
  even before your first result of the day.
- The open opponent panel shows library count and starting size, hand size,
  graveyard count and total graveyard mana value above the card list.
  In Stream Kit’s **What they’re on**, you can show or hide each of those
  stats and lands played independently.
- The opponent rail offers lands played, cards left in the library, hand size,
  graveyard size and total mana value in the graveyard. Opponent only starts
  on the right and remembers its side separately.
- Minimal uses icons and values in play. Customize keeps text labels.
- New overlays show the flood meter above the full daily record. Rail and Bar
  start at 84% opacity and open panels at 83%. The overlay follows the
  tracker's address automatically, including when reconnecting.

- **Customize rails** lets you drag, hide and reorder stats separately for each
  rail. The opponent rail shows colors and lands played by default.
  Removed the Seen count from the overlay and its customization options.
- **Background opacity** groups the minimized and open panel sliders. 0% clears
  the background and 100% makes it solid. Saved intermediate settings keep
  their old appearance. High contrast locks both at 100%. The Stream Kit overlay
  also uses literal percentages and defaults to 72%.
- Bar and Minimal snap flush within 40 px of the top or bottom. Turn follows
  Opponent by default. Minimal uses icons for land odds and library size.

- In Customize, Overlay settings and Done now match the height of the pills on
  Bar and Minimal. Scores and labels stay inside their borders.

- Bar and Minimal now share a 52 px height and 22 px button text at 100% scale. Both grow to fit
  the opponent’s deck name. Bar separates buttons and stats with thin vertical
  lines. The eye stays the same color and has a slash when its panel is hidden.
  Minimal still flashes when the opponent plays a new card.

- Fixed hover cards getting cut off in short opponent and deck panels.
  The whole card and its details now fit in preview and during games.

- **Preview overlay** at the right of the overlay status in Settings shows a sample game without a time limit, even with
  Arena closed. Click **Customize** to change settings live. Edits save as you go.
  Preview stays on over the Arena lobby and ends when a game starts, you leave
  Settings or you click the red **Stop preview** button. New diagrams
  show which panels each option opens.

- **A bar in place of the rails.** Settings → In-game overlay has a new **Minimized appearance**
  choice, with a picture of each: **Rail** (the slim strip on the left or right edge of the
  screen, as before), **Bar** or **Minimal**. The bar is one small strip in place of both
  rails. Its Deck and Opponent buttons show and hide the two panels, and the Opponent
  button carries their colors and deck name during a game.
- **The bar attaches to the edges of the screen.** It starts in the bottom-left corner.
  Drop it near the top, bottom, left or right and it snaps flush to that edge, the way
  the rail sits in its edge; anywhere else it floats.
- **A minimal bar.** Minimal shows one line of white text on a
  half-dark strip (its own Minimal opacity, 50% to start), with the same buttons and the same Customize.
- During loading and on Arena Home, Bar and Minimal show only the logo and gear.
  The controls return automatically when a game starts.
- Fixed a macOS crash when switching back to Rail from the dashboard or turning
  off the opponent panel.
- **Pick what the bar shows.** The bar's gear opens Customize: drag the pills into a new
  order, or onto Hidden to take them off. You can show land odds, library, today's
  record, the turn, flood or screw, opponent lands played and your
  rank.
- **A simpler deck list.** The overlay's ⚙ settings have Deck list: Full or Deck tracker.
  Deck tracker shows the deck panel the way the Stream Kit's deck tracker does: copies
  left, name, cost and next-draw odds, and nothing else.
- In Settings the In-game overlay and Buy on Paper cards now each take a full row.
  Restore defaults puts the minimized style back to Rail.
- Fixed: dragging a rail or panel and then changing an overlay setting could put it back
  where it was.
- Fixed: changing the overlay's panels or minimized style in Settings in the first second
  or two after the overlay started could make the overlay quit.

### Accessibility

- **Colorblind colors in the in-game overlay.** Open the overlay's ⚙ settings and pick
  Colors: Colorblind. Wins then show in blue instead of green (losses stay red), card
  names by type use colors told apart without red and green, and the flood meter's
  normal zone turns a light grey.
- **High contrast in the in-game overlay.** The same Accessibility group has High
  contrast: brighter text and lines on a solid background, whatever the opacity sliders
  say. Both settings apply to the deck panel and the opponent panel.
- **Colorblind colors in the dashboard.** Settings → General → Appearance has Colors:
  Standard or Colorblind. Colorblind shows wins in blue instead of green everywhere in the
  dashboard (badges, win rates, bars, the matchup grid); losses stay red, and a small
  bubble under the switch shows the colors before and after. The same card
  also holds Theme: Dark or Light, the same choice as the sun and moon button at the top.
  Both are remembered by this browser.
- **Colorblind colors in the Stream Kit.** The Stream Kit page has one Colors choice for
  every widget, under Getting started. Pick Colorblind, then copy each widget's link into OBS again.
- **Colorblind colors in the PDFs.** Every report dialog (the game report and whole match,
  the Deck Report and the Games Report) has Colors: Standard or Colorblind, beside Light and
  Dark, with a small bubble under it showing the colors before and after. It starts on the
  dashboard's own choice each time and you can pick either. With
  Colorblind, wins are blue instead of green, losses stay red, and the game report's life
  chart draws your line in blue.
- **Easier to read in places.** A few text colors were a little too faint to read
  comfortably: the dark theme's quietest grey, and in the light theme the gold, the replay
  teal, the win green, the "on the play" teal and the opponent's life line. Each is now a
  touch darker (or, for the grey, lighter) so it meets the usual contrast guideline.

### Replay

- **Faster export** is an optional variable frame rate mode. It stores fewer
  copies of still images while keeping the full timing of motion and pauses.
  Constant 30 fps remains the default and the fallback if the browser changes
  frame timing.
- Clips wait only for artwork they show. Video export keeps the table framing
  steady, times damage flashes to the video and assembles long MP4s in batches.
  Opening the replay list also prepares the local card data for the first game.
- **Notes** or **N** pauses the replay so you can pick reasons and write a note
  for the whole game. Save updates Review and Game Detail. The Notes button
  stays the same after saving. Bookmark and its navigation buttons sit at the
  far right of the playback bar.
- Bookmark pins sit below the timeline so you can drag the playhead from a
  bookmarked moment. Click the gold pin to jump back to it.
- **Bookmark** now waits for Save or Enter before adding a pin. Escape works
  without clicking the note first. Cancel or click away to discard a draft.
  Keyboard focus uses a gold border inside the bookmark button.
- Creatures that enter with counters now show the power and toughness Arena
  recorded on entry, including in older replays with that data. Counter badges
  sit below the card name. Attackers glow in place so the opposing row stays clear.
- New recordings track creature abilities as Arena reports them, including
  temporary hexproof and indestructible. Flying, reach, double strike and
  other abilities appear as colored icons at the bottom left, even on tapped
  cards. Hover to see every tracked ability. A thin purple edge matches the **Zzz** badge for
  summoning sickness. These indicators also appear in exported videos.
  Older games use printed abilities, recorded keyword counters and estimated
  abilities from attached Auras and Equipment. For example, Sheltered by
  Ghosts adds lifelink and ward to the creature. Hover to see the source.
- Replay Options adds Deep Teal, Midnight Blue, Espresso and Sage felt, plus
  Ivory, Copper, Aqua and Orchid sleeves. The new **Textured** and **Smooth**
  styles have higher-resolution sleeves, tighter shadows and a thin wood
  border that gives more room to the felt. **Border** also offers **Black**,
  **Carbon fiber** and **None** for a borderless table. **Restore original
  colors** brings back your pre-update felt and sleeve colors.
- **Next combat** in Actions (or **C**) skips empty combat phases and pauses
  when the next attack begins. Older games can jump to a block or combat damage
  when the attack is missing.
- Blue sparkles on the timeline mark turns from the latest saved **AI Coach**
  review. Hover or focus to read the advice, click to jump to the turn, or
  hide the markers in Replay Options. Opening a replay uses no AI credits.
- Search the Actions log for a card, spell or combat step. Enter and Shift+Enter
  pause the replay at the next or previous match.
- Hover over the timeline to see the turn, time and action before jumping.
- **Clip** lets you highlight a range on the timeline, adjust the handles or
  press **I** and **O** to mark the start and end. **Clip this turn** selects
  a whole turn. Preview the selection before exporting it as an MP4.
  The teal **Clip** button matches **Bookmark** in height and fills in while
  you edit a clip. Bookmarks remain independent.
- **Export video** pauses playback when opened. **Custom clip** keeps your
  selection across dialog closes and retries while the replay is open.
- Fixed overlapping player stats and elapsed time in videos exported from smaller windows.
- Playback controls and shortcuts stay inactive while a video renders. Cancel
  remains available. The replay returns to your position when the export ends.
  If the browser cannot draw the table, export now reports the problem.
- Keyboard focus now circles the playhead, keeping the turn labels and Play button clear.
- Clicking near a turn boundary now takes you to the turn shown by the color under
  the pointer. Leaving Go to turn blank keeps your position.
- Fixed a time counter that could show more elapsed time than the total game length.
- Space now toggles a focused checkbox in Replay Options or Export video without
  starting or pausing the replay.

### Reports of the games you pick

- **Pick games on the Review page.** Every loss and win card has a checkbox. Tick a few,
  from losses and wins alike, and "3 selected · Clear all · Games Report" appears at the
  top right, staying in reach as you scroll.
- **Pick games on All Games.** In Edit mode, a Games Report button sits beside Delete and
  reports the games you ticked.
- **The report.** A summary and the list of those games, then, for up to 25 games, each
  game's own pages: result, opening hand, life chart, your notes, the turn-by-turn table and
  any saved AI Coach answer. Opponents' names are hidden unless you turn that off. Handy for
  sending a few games to a coach.

### Review

- Best-of-3 review cards show the game results and match score. Switch games in **Game details**. Both the game page and Review show sideboard changes from Game 1 to Game 2 and from Game 2 to Game 3.
- **Every reason can be edited.** Settings has a new **Review reasons** card. For losses
  and for wins you can rename any reason, hide it, delete it or add your own, the
  built-in ones included. Renaming one changes it on every game that has it. A new name
  that another reason already has asks first, then merges the two. Deleting takes the
  reason off its games after a confirmation that says how many, with Undo for ten
  seconds. **Manage reasons** on the Review page and **Edit reasons** on a game's page
  open the card, and its **(?)** explains each control.
- **Merge a reason into another.** Each row has a Merge button with a list of your other
  reasons: pick one, confirm, and its games move there. A reason of yours whose name looks
  like another's says so ("Similar to Flood") with the merge one click away, and a **Look
  alike** filter lists them.
- **Shown is per side.** Each reason has one switch for losses and one for wins. A reason
  you added on a loss is listed for wins too, switched off until you turn it on.
- **Tags are now reasons.** The Tags line on a game's page is gone. The update turns
  every tag you wrote into a reason, once: a tag that matches a reason ("MANASCREW",
  "flood") joins it, and every other tag becomes a reason of your own. A tag used on
  fewer than three games starts hidden, so it does not crowd the chips; it stays on its
  games and is still counted. A tag that cannot be a reason (on a draw, or longer than
  30 characters) is added to that game's note. The Review page says once how many there
  are, and Settings → Review reasons has a **From your tags** filter to tidy them. The
  text of your old tags is kept in the database.
- Restore defaults puts the built-in reasons back (names, shown, deleted ones returned)
  and keeps the reasons you added.
- The Wins list says what "Worth a look" holds: a win at 5 life or less, after a mulligan,
  or against the deck you lose to most.
- The note box and the "Your own reason" box show one thin purple edge while you type.

### Deck page

- **Mana Curve on the deck page.** A new section shows your spells by cost, creatures apart
  from other spells, on a chart with a count axis and grid lines, with each column's cards and
  their costs on hover, plus the average cost, your lands and the colors your spells ask for. The Deck Report PDF shows the same figures, and the
  game report PDF adds a one-line curve under your deck's name.

### Pioneer

- Arena games and deck formats recorded as Explorer now display as Pioneer
  in the tracker, Deck Manager and AI Coach. Existing games keep their
  original queue IDs and match lengths.

### AI Coach

- **Entire match** is the default Coach view for a completed Best-of-3. Check the price and preview all games in one request, or choose **This game**. The saved match answer is available from every game and in the whole-match PDF.
- Review your swaps and cuts, then compare next-time suggestions on the play and draw using your deck's history against that archetype. You choose whether to save a plan or replace existing swaps in the Sideboard Guide.

- **Deck AI cost preview.** Enter your API key and pick a model to see the
  estimated cost of automatic deck naming for one game and 100 games.
  Deck AI stays off by default. AI Coach runs only when you ask.
  The Grok instructions explain how to check API funding separately from chat access.
- **Optional monthly AI spending limit.** Settings → AI offers $10 as a starting
  amount. Choose your own amount and save to enable it. At the limit, hosted
  Coach and automatic Deck AI pause until next month or until you raise or remove
  the limit. Local models keep working. Only priced requests in this tracker count.
  The last request can take you over the limit.

- **More room for long games and large decks.** Hosted game reviews, sideboard
  plans and losses reviews now allow 16,000 estimated input tokens and request
  up to 16,000 output tokens each. Longer requests can cost more. When a hosted
  review reaches its output limit, Tapps explains the possible charge and stops
  without retrying. Claude 5 uses low effort and estimates include thinking.
  [#70](https://github.com/pattont/MTGA-Tapps/issues/70)

- All providers now report cut-off answers and refusals without saving
  unfinished reviews. Tapps keeps the reported usage, including separately
  counted Grok reasoning tokens. Grok now shows only an estimated cost because
  reasoning can exceed the requested token limit. Ollama and LM Studio retries respect the
  configured context size.

- **The AI Coach knows your mana curve.** Game reviews, sideboard plans and losses reviews
  now tell the AI your deck's mana curve, average cost and land count.

### Brawl in Review and the AI Coach

- **Review shows the commanders.** A Brawl game's card and its Game details show your
  commander against your opponent's, each with its art and the card on hover. "Lost to
  most" and "Beat most" count Brawl games by the opponent's commander, and a win against
  the commander you lose to most is flagged as worth a look.
- **The AI Coach knows it is Brawl.** A game review and a losses review now send both
  commanders, their card text, and one line of Brawl's rules (singleton, the command
  zone and its extra cost, the free first mulligan). The losses review's strip and the
  Deck Report name the opponent's commander for a Brawl game.
- **Share names the commander.** For a Brawl game, the posts, the YouTube title, the
  PDF report and the file names call your opponent's deck by their commander, and the
  Replay list's search finds a game by it. A long pair of partners is shortened in a
  post so it still fits on X.
- **All Games names the commanders.** Opening a Brawl game's row shows your commander
  against your opponent's, as Recent Games does, and both tables now show the card on
  hover.
- **Fixed:** a Brawl game review told the AI your commander was "None".
- **Fixed:** a win with no recorded ending read "Lost on turn N" on the Review page.
- A 100-card list adds about 450 tokens to a game review. Card text is still sent only
  for cards seen in the game. When a prompt has to be cut for a small local model, a
  Brawl list's lands go as a count.

## 0.8.0

**Your opponent's deck gets a real name, for free, and a Matchups section shows your record against each one, with each of your decks. An AI Coach can look at a game, read your last losses with a deck together or suggest a sideboard plan, with your own key or a model on your computer. A Review page sorts your losses and wins by what decided them, any game can be shared as a post, a video or a PDF, and games and decks can be deleted.**

### Opponent deck names

- **A name for the deck you are facing, with no AI key.** "Mono-Green Landfall" where the tracker used to say "Mono-Green". It compares the cards your opponent shows with the current meta decks of each constructed format, then with archetype rules, then with the deck's colors and card types. Under three nonland cards, the deck keeps its color name.
- **Every name is colors plus a type** ("Orzhov Lifegain"), one per match, and never swapped for a vaguer one. It shows on Game Detail, the Live Scoreboard, the overlay's opponent panel, the Stream Kit and replays; in Brawl the commander stays the name with the deck type beside it. Games recorded before this version are named in the background.
- **Deck AI still counts**, after a meta or archetype name, and now picks from the format's deck types so its names line up with the rest.
- **Fix a name.** **Change** on a game page names that match's opponent deck (colors plus a type you pick or type). **Rename** on an opponent deck's page renames a name everywhere, as a rule you can remove in **Settings → Deck naming**. Your names come before every other and stay on your computer.
- **A Deck naming card in Settings.** The names come from one file downloaded from GitHub at most once a day, with a copy in the app, so naming works offline. Nothing about your games is sent, and the switch only stops the download. The file is built from untapped.gg ladder data and MTGOFormatData's archetype rules (MIT).

### Matchups

- **A Matchups section on the Overview**, right after Decks, in place of the Opponents section: **Most faced**, **Best matchup** and **Toughest matchup** tiles, then three views. **Decks** is a grid of opponent decks against all your decks and your seven most played, each cell your win rate and record on a green or red tint. **Colors** is the same grid by opponent color combination, and **People** lists your 50 most-faced opponents.
- **Decks of one archetype share a row** ("Mono-White Lifegain" and "Orzhov Lifegain" are both Lifegain). **Group: Archetype | Exact name** shows every name on its own row.
- **Each opponent deck has its own page:** your record on the play and on the draw, in ranked and casual queues, in Best-of-1 and Best-of-3 with games 1, 2 and 3 apart, your decks against it, the cards it played against you most and your last 30 games. The page has its own address, and Back returns to Matchups as you left it.
- **Deck pages get the same Matchups section** for that deck alone, in place of Vs Opponent Colors, with Bo3 game 1 and games 2–3 columns.

### Sideboard guide

- **Plan your sideboarding against each deck.** An opponent deck's page has a **Sideboard guide** tab: pick your deck and write the cards you bring in and take out, with a note. One plan covers every deck of the archetype.
- **What you actually did, beside it:** your Best-of-3 record before and after sideboarding, and every swap you made with your record in those games. **Start from your last match** fills a plan from that match.
- **In the overlay between games** of a Best-of-3, the deck panel shows your plan in place of the library. The Stream Kit overlay widget does the same.
- **A conceded match counts.** Arena's match result is now saved, so a match someone left at 1–0 no longer hangs, and older ones count for the side that was ahead. A match that ended early shows its game score with a note.
- Plans stay on your computer. Backups carry them and Reset tracker data keeps them.

### AI Coach

- Best-of-3 review cards show the game results and match score. In **Game details**, switch games in place and compare sideboard changes with the previous game or Game 1.
- **Entire match** is the default Coach view for a completed Best-of-3. Check the price and preview all games in one request, or choose **This game**. The saved match answer is available from every game and in the whole-match PDF.
- Review your swaps and cuts, then compare next-time suggestions on the play and draw using your deck's history against that archetype. You choose whether to save a plan or replace existing swaps in the Sideboard Guide.

Optional, with your own key (OpenAI, Anthropic, Google or xAI) or a model on your computer. Nothing is sent until you click, never your name or your opponent's, and the cost is shown first.

- **On any finished game.** Game Detail's notes section is now **AI Coach & Notes**. Write what you think happened, click **Ask the AI Coach**, and get the short version, takeaways you can add to your note, and the turns that decided the game, each linked to the timeline and the replay. Notes now save on their own; there is no Save button.
- **On your losses with a deck.** A deck's page (and an opponent deck's page, for your deck) can read your last 5, 10 or 20 losses together and say what repeats, which losses show it and what was luck. It needs three losses.
- **A sideboard plan.** The Sideboard guide can suggest cards in and out, checked against your list and shown beside your own record. It becomes your plan only when you click **Use as my plan**.
- **The cost before you click**, with the provider, the model and the size; **What is sent** shows the exact text. Answers are checked (a turn or a card that was not in the game is dropped), saved with what they cost, and can go in the game's PDF and the Deck Report.
- **Settings → AI.** One switch turns every AI feature off and each feature has its own. The provider, key and model have their own card, with each model's price and a **How to get a key** guide. A monthly total lists every request. Prices are looked up from public price lists, only for the models you use.
- **A model on your own computer.** Ollama and LM Studio are offered beside the hosted providers: no key, no bill, and nothing leaves your machine.

### Review your losses and wins

- **A Review page**, from a tile in the sidebar: each loss on a card with what the tracker knows, and one click files a reason (Misplay, Play sequencing, Attacks and blocks, Use of removal, Misclick, Bad keep, Mana screw, Rushing, Tilted and the rest, or your own words). The tracker suggests a reason from the land count but never picks one.
- **Game details** shows your mulligans, marks the cards you bottomed and counts your kept cards by type. A divider separates your hand from pictures of the cards your opponent cast or revealed. The recap also shows life by turn, the timeline and the AI Coach's answer. You can step through games without closing it. **Share** and **Watch replay** are on every card.
- **Timeline** has a wider search box in both the recap and the game page. Search for a card or text, choose an event type and switch between **Everyone**, **You**, **Opponent** and **Game**.
- **What repeats** puts what you said beside what the tracker saw (losses after two in a row, early concessions, mulligans, mana screw and flood, the deck you lost to most), against the period before.
- **Wins too.** A **Losses | Wins** switch turns the page to your wins: never a backlog, it opens on the wins worth a look, with reasons of their own. An **Opp** color picker narrows either side.
- **Replay bookmarks.** Press **B** in a replay to mark a moment with a note. Bookmarks are gold pins on the bar and are listed on the game page and the Review page; a game with one counts as reviewed.
- Reasons and bookmarks stay on your computer, and backups carry them.

### Share a game

- **A Share button on every game page**, with three tabs. **X**: suggested posts written from the game, X's character count, and how long the game's video runs against X's 2:20 limit. **YouTube**: a title and a description. **PDF**: a report of the game, light or dark, or of a whole Best-of-3 in one file. Nothing is posted for you.
- **Hide opponent's name** is on every time and keeps their name out of the post, the PDF and the video; the replay's video export gains the same box. Videos and PDFs are named after both decks and the date.

### Share a deck

- **A Share button on every deck page**, first in the row: Share, Copy Arena Deck, Buy on Paper. **X**: posts written from the deck page's own figures, and a 1600×900 picture of the deck to copy or save, since X cannot take a picture from a link. **PDF**: the Deck Report for that deck.

### Deck Report and Games Report

Two PDFs made on your computer, with no AI. Both hide opponents' names unless you untick it.

- **Deck Report**, from All Decks, All Games or a deck page's Share: a deck's results (or every deck's) to share with someone helping you improve. Page 1 has your record, what stands out, your matchups and draw quality. Then come the deck list with a mana curve, Combat & Resources, every win and loss with your notes (a Best-of-3 match together), a turn-by-turn table per game, and your saved AI Coach answers.
- **Games Report**, from All Games: the games the page is filtered to, as a summary page and one row a game.
- **Which games**, in both: by period, or your newest 10, 25, 50 or 100; both results, only wins or only losses.

### Delete games and decks

- **Edit** on All Games ticks games to delete, with a confirmation listing what goes with them; a Best-of-3 goes whole. **All Decks**, a new page above All Games, lists every deck and deletes a deck's games the same way (the deck stays in Arena and in Deck Manager).
- Every delete saves a backup first, and nothing that is being played can be deleted.
- **All Games shows a Best-of-3 as one row**, as Recent Games does.

### Game Detail

- **Your Deck:** the deck you played as stacked cards by type, with the sideboard below. In games 2 and 3 of a Best-of-3, the cards you boarded in and out sit on top. It replaces the Deck w/ Changes table.
- **Card pictures arrive at once.** A page asks for all its missing pictures in one request (a deck took about 17 seconds, now about one), and the browser remembers them for a month.
- **A quieter Watch replay button**, outlined in teal like Share beside it.

### Damage counted correctly

- **Damage dealt is damage to your opponent, counted once.** A combat hit was usually counted twice, and damage to creatures and life you paid were counted in. New figures: **Damage to creatures & planeswalkers** and **Life paid**.
- **Games since October 2026 are recounted.** Older games keep their numbers, marked **Old count**, and the two kinds are never averaged together. A deck's Aggro / Midrange / Control profile uses the new numbers once it has enough games counted that way.

### Also new

- **Brawl summary:** four cards of one height (your record, your record by queue, best commander, worst opponent commander). Best and worst need five decided games, and every commander name shows its card on hover.
- **Color filters** on the Overview's Decks table, All Decks, All Games, the Replay list, Review and Deck Manager, each with mana symbols and a search box.
- **Replay list:** an All / Wins / Losses switch, each side's colors in a column of its own, and the list remembers where you were.
- **Buy on Paper:** every store shows how old its prices are. Card Kingdom prices count only near-mint stock and its links use Tapps Tracker's partner code. CoolStuffInc and StarCityGames are off the list.
- **Deck Finder:** results show each deck's colors, an open deck lists its cards by type with mana costs, YouTube videos that link a Moxfield deck show up, and new installs start with more creators.

### Fixes

- **A deck renamed in Arena stays one deck:** its earlier games take the newest name. To rename a deck, rename it in Arena and play a game.
- **Sideboarding no longer changes your deck.** The cards you swap in for games 2 and 3 no longer make a new deck version or show as cut cards.
- **A card your opponent steals stays yours** in their colors, their deck name and the Deck AI guess.
- **Your own fetch lands show in the timeline and the replay.** Cracking Flooded Strand, Prismatic Vista or Evolving Wilds now shows the activation and the sacrifice, the land goes to the graveyard in the replay, and the 1 life it costs is its own line instead of merging into the next life change. Arena logs that moment only as a summary when your library has more than about 50 cards; games recorded before this update keep the old replay. (#69)
- **Your opening hand shows in the replay after a mulligan.** It was face down and one card short.
- **Gemini's thinking models** no longer answer with nothing while still billing for it, and the key now travels in a request header. Deck AI asks once more when a provider answers that it is overloaded. (#65)
- **A page left open across an update** picks up the new version by itself, where it used to fail with "Could not load the PDF maker".
- **A set name with an underscore** ("4 Omniscience (MPS_AMONKHET) 34") is no longer read as part of the card's name in Deck Finder and Deck Manager. Decks saved that way are corrected at the next start.
- **Collection export** no longer writes another of Arena's card tables as your collection.
- **Recent Games, All Games and the Decks tables fit a 1366-pixel window** without scrolling sideways.
- **Sidebar:** the entry for the page you are on stays lit and goes to the top of the page; Live Scoreboard, Review, Replay and Deck Finder list only Back to dashboard.
- Traditional Draft and Traditional Sealed are recorded as best-of-three.
- The portable Windows download is now named `MTGA-Tracker-<version>-windows-portable.zip`.
- Smaller: deck art behind a page for cards from a new set, mana cost numbers in the dashboard's own typeface, a shorter version for builds between releases, the highlighted option in the dark theme's deck and color dropdowns, and Stream Kit's Copy link and Preview at the bottom of each card.

## 0.7.8

**An opponent panel in the overlay, records that count today instead of a "session", a Challenges page for games with friends, and pages that stay quick with tens of thousands of games.**

### Opponent panel in the overlay

- **See what your opponent is on without leaving the game.** With the in-game overlay on, a second panel now appears on the other edge of the screen during games. It names their deck (their commander in Brawl, a guess from your own history when Deck AI has named decks with those cards, otherwise their colours), shows your record against it, and lists every card they have played by type with mana costs, laid out like the deck panel (lands fold into one row). New plays light up for a moment, and hovering a card shows it.
- **Fold it away and still see the gist.** Folded, it is a small rail with their colours, how many different cards they have played (it pulses when a new one appears) and your record against them. It has its own pin and hotkey (`Alt+Shift+O`, `⌥⇧O` on a Mac), and it hides between games.
- **Pick which panels you want.** Settings → In-game overlay → **Panels**: **Both** (the default), **My deck** (no opponent panel, and it costs nothing while off) or **Opponent** (the deck panel and its rail go away and the opponent panel takes the side you chose under Dock; the overlay's ⚙ settings then open from the gear on the opponent panel or from the tracker's menu).

### More in the overlay

- **A flood meter at the bottom of the deck panel.** During a game it shows lands seen against what your deck should give, with the gold Mana screw zone on the left, the blue Flood zone on the right, and the status (Normal, Flooding, Mana screw, Land streak). In ⚙ → **Flood meter**, put it **Above** today's record (the default), **Below** it, or turn it **Off**. Today's record and the flood meter sit together in a framed **Bottom of the panel** group, under Rows.
- **Today's record can look like the Stream Kit Record widget.** ⚙ → Today's record → **Full** (it replaces Split) shows today's record and win rate, your rank in ranked games, your record with the current deck today, and Play and Draw columns with your win rate on each side and the record under it.
- **Cards beside the open overlay can be clicked and dragged.** The overlay kept the space where its card preview and sideboard appear, so on a smaller screen the leftmost cards in your hand ignored the mouse until you collapsed the panel. That space now belongs to Arena unless the sideboard or the settings are open in it.
- **A hovered card no longer stays highlighted** after the mouse moves from the panel onto the board.
- **The panel is a little taller by default.** **Max panel height** now defaults to 850 pixels instead of 800, which cut a 16-row deck list off by a few pixels. A height you chose yourself is kept.

### Today, not "this session"

- **Every record now counts today, from midnight.** A "session" ended when you restarted the app or took a four-hour break, which nobody plays by: a restart at 11:45 PM zeroed your record, while the app left open overnight kept counting. The Live Scoreboard, the overlay and the Stream Kit now all show **Today**: every game that started since midnight on your computer's clock. A game that starts at 11:58 PM counts for the day it started.
- **The Overview's Sessions table is now Days**: one row per day you played, with the time you played and how many sittings it came in (a game an hour or more after the last one starts a new sitting), games, record, play/draw and win rate. **Session Fatigue** is now **Games Into the Day**: your win rate by how many games into the day you were.
- **Stream Kit links keep working.** The Record, Recent games, Game result and Intermission widgets lose their Session | Today choice; a link with `period=session` or `period=today` simply shows today. Your rank climb counts from midnight, and the Intermission card no longer shows how long the session ran.
- **Settings → Sessions is gone**, along with its break setting; there is nothing left for it to change.

### Live Scoreboard

- **A Today box with more in it.** The record and win rate with a win/loss bar, your record on the play and on the draw, the current streak, how many games were flood or mana screw, and each deck's record today. **Today's Games** below it holds exactly the games the record counts, so after midnight yesterday's last game no longer sits under Today. The Runtime and Tracker tiles are gone.
- **More during a game:**
  - **Land meter:** lands seen against what your deck should have given you, on a gauge with the flood and screw zones, plus the chance your next draw is a land.
  - **Opponent's cards:** everything they have played this game, by type with mana costs, in its own box beside the feed.
  - **Best-of-three score** beside "Game 2 of 3".
  - **Your record against their colours:** "14–19 vs Azorius decks" under the opponent's name (not in Brawl, where the commander record shows).
  - **Search and filter the feed** by card name or any text, by event type or by who acted. Game Detail's timeline gets the same search box.
- The games list has an **All games** link, and the page no longer grows a second scroll bar with a long list: only the list scrolls.

### Challenges: games against your friends

- **A Challenges page for your Direct Challenge games**, in the sidebar below Formats. It shows your record against each friend (a Best-of-3 counts once) and every game you played against them, with replays, 20 to a page and searchable by friend or deck. No challenges yet? It tells you how to start one.
- **Bragging rights for the group chat.** At the top: your match and game record, how you do on the play and on the draw, and your current and best win streaks. Below that: your Favorite victim and your Nemesis (the friends you beat and lose to most, from two matches on), your Best and Worst deck (from three games), your Fastest win and your Longest game. The friends table shows the colours each friend plays and your current streak against them, and a Your decks table shows how each deck has done against your friends.

### Saved game modes

- **Keep friendly test games out of your stats.** Settings has a new **Saved game modes** card. Its **Direct Challenge** switch decides whether games against a friend are saved. Switch it off while a friend helps you try out a deck, and those games stay out of your stats, deck records and today's record (they still show on the Live Scoreboard and in the overlay). It is on by default, so nothing changes until you switch it off, and a change applies from the next game.
- **Save the modes the tracker used to skip, if you want them.** The same card lists Jump In!, Midweek Magic, Momir, Welcome Deck Duels and practice games vs Sparky. They stay off by default, so nothing changes; switch one on and its games are saved and show in your stats from the next game.

### Overview

- **Formats is split into Constructed and Limited**, each with its own heading and sorted on its own, so the per-set draft and sealed rows sit together.
- **Play / Draw shows how often you are on the play.** A new **% of Games** column gives each side's share of your games in its own colour (teal for the play, purple for the draw). On a typical laptop or desktop window, Play / Draw and Momentum now sit one above the other so neither table cuts off its Win Rate column; on a wide screen they stay side by side.
- **"Last 7 days" means seven calendar days.** The Period filter and the Win Rate Trend's day ranges counted back in hours from the current minute, so games dropped out one at a time through the day. They now cover today and the days before it, from midnight: Last 30 days is today plus the 29 days before, and the trend's Day is today.

### Game Detail

- **Your opening hand as cards.** The Opening Hand section shows the hand you kept as card pictures, in hand order, in place of the table. A line above counts it by type ("7 cards · 3 Lands · 2 Creatures · 2 Instants"), hovering a card shows it full size and clicking opens its card page. The cards are the same size as the ones in Your Deck below; in a window too narrow for the whole hand they overlap like a held hand, and the card under the pointer comes to the front. Mulliganed hands are still listed above it.
- **Deck size and how many cards were left in each library.** Combat & Resources → Cards has two new rows for you and your opponent: **Deck size** (your opponent's counted from Arena's opening hand and library, so you can spot a 61-card or 80-card deck, and shown for past games too) and **Library left at the end**, from Arena's own count of each library. A game that ended right after a mill too big for Arena to log in full shows a dash rather than a number that might be wrong, and so do games recorded before this version. The deck page shows the average library left.

### Faster with a long history

- **The Overview, All Games and deck pages load several times faster** once you have thousands of games. In our tests with about 38,000 games, the Overview opened in about 1 second instead of 9 the first time (and instantly after that), All Games in under a second instead of 5, and a typical deck page in under half a second instead of 5.
- **Filters cost what they show.** A week of games, one deck or one opponent no longer reads your whole history. A 7-day Overview that took 3 seconds at that size now takes about a quarter of a second.
- **Card pages and search keep up.** A card's page opens in about a third of a second instead of 2, and search answers each letter instantly instead of taking up to 2 seconds.
- **Pages are ready when you look.** With a very long history, the Overview and the pages you opened lately are brought up to date in the background a few seconds after each game, and the Overview is worked out at launch, so opening them doesn't wait. A history of normal size already opens that fast and is left alone.
- **Changing the trend's range is instant.** Picking 90 days or the last 50 games on the Win Rate Trend no longer works the whole Overview out again.
- **No slowdown while you play.** An Overview left open no longer recalculates every 20 seconds during a game.
- **Merging a big backup takes seconds, not minutes.** Adding 37,000 games from another computer's backup took over 8 minutes; it now takes about half a minute, with the same result.
- **Less memory.** Recently opened pages kept ready to show again are limited to 64 MB however large your pages grow, and a page opened in two tabs at once is built once.
- **macOS: the dashboard runs at full speed.** macOS treated the tracker as an idle background app and slowed every dashboard page down about four times. The tracker now tells macOS it is working. Your Mac still sleeps as usual.
- **Very long histories load on Windows.** Past 32,766 recorded games the Overview and All Games failed to load on Windows. They now load at any size.
- **Nothing to do after updating.** The first launch prepares your existing games in the background (a few seconds for a very long history) while tracking starts right away, and every page shows the same numbers as before.

### Stream Kit

- **The Stream Kit has its own page.** It had grown to most of Settings, so it moved to a page of its own: the broadcast icon at the top right, between the light/dark switch and Settings. The widgets are grouped as Your deck, The game, Your record and Breaks, and the sidebar jumps between them. Settings → Streaming now just links to it, and your widget choices and links are unchanged.
- **Size, background and the credit are set per widget.** Each Stream Kit widget has its own Size and Background, and a **Show “Tapps Tracker” credit** checkbox beside Preview, so one source can be bigger or text-only without changing the rest. The size, background and credit you had picked for all widgets become each widget's starting point.

### Settings

- **Restore defaults.** The bottom of Settings has a **Restore defaults** button. It lists what goes back (startup, updates, saved game modes, the overlay, Buy on Paper and Deck AI's on/off) and what stays (your Deck AI keys, Deck Finder creators, Stream Kit links, backups, games and decks) before it changes anything.
- **Clearer name for the data reset.** The link in Settings' Tracker card that resets your games and stats is now called **Reset tracker data**, not "Reset Settings", since it never touched your settings.

### Fixes

- **Overlay: no more cards listed that a big mill already took.** When more than about 25 cards leave your library at once (an opponent milling half of it), Arena's log leaves the whole move out, and the overlay went on showing every copy as still in the library. It now reads your full library whenever you search it, which Arena does list, and corrects every count from that. Until then it says how many cards left unnamed, marks each count as the most that can be left (≤4), and works the odds out over the cards it cannot place. The Stream Kit's in-game panel and deck list do the same.
- **No more doubled events after Arena resends the game.** Arena sometimes repeats earlier events when it resends the whole game state, and the tracker recorded them again: a land "sacrificed" twice, or a land played twice. Repeats are now skipped.
- **A renamed deck's next game uses the new name.** If you renamed a deck and played it right away (for example a deck added from Deck Finder under its video title), that first game was recorded under the old name. The game now takes the name the deck has when you queue.
- **Collection export no longer gives wrong copy counts.** A scan could take another of Arena's card tables for your collection and export 39 to 81 copies of every card. Such a table is now skipped; if your collection isn't found, the export says so instead of writing a wrong file.
- **Windows: a blocked update no longer closes the tracker for good.** When Windows Smart App Control blocked the update's installer, the tracker had already closed to make way for it and nothing reopened it. Now the version you had comes back by itself, and the update status says Windows blocked the installer (it isn't code-signed yet) instead of only "Update failed".
- **Replays of Leyline games on the draw.** In a game recorded before 0.7.7 where you began with a Leyline on the battlefield and your opponent went first, the replay listed the opponent's whole first turn under Pre-game and showed an empty "Turn 1 – Your turn". Turn 1 is now the opponent's and holds their first turn.
- **Replay: fetch lands leave when sacrificed.** Fabled Passage, Escape Tunnel, Strip Mine and other cards sacrificed for their own ability used to stay dimmed on the battlefield until the next action. They now go straight to the graveyard.
- **Rooms and split cards show one cost.** A two-part card's mana cost on the deck and game pages could change between launches. It is now always the front face's.
- **The Stream Kit's Opponent widget shows mana costs and card art.** Each card was listed with its type attached ("Ajani's Pridemate (Creature 2/2)"), which left it with no cost, no art, and out of mana-value order. It now lists the card by its name, and a creature cast at two sizes counts as one card.
- **Dropdown arrows sit inside the box.** On some dropdowns the arrow touched the right edge; every dropdown now has it inset.

## 0.7.7.1

**Deck Manager works with Arena again.**

- **Fixed:** on macOS 27.2, Load Arena decks, Rescan, Add to Arena, backups and moves all failed with "Tapps Tracker lost its connection to Arena." macOS 27.2 changed how one app may attach to another; Tapps Tracker now uses an updated connection library that works with it. (This one affected Mac only.)
- **Fixed:** Load Arena decks and Rescan Arena failed with "A fresh Arena roster is required" once Arena had your decks loaded (since 0.7.6, on Mac and Windows). Changes to your decks in Arena still start from a list fetched from Arena's server.

## 0.7.7

**Six new Stream Kit widgets, a faster and lighter tracker, and fixes for dates, collection export and Leyline replays.**

### Stream Kit

- **Six new widgets** (Settings → Streaming):
  - **Scorebug:** both players, life totals that flash on a change, the turn with a timer, and the Bo3 score.
  - **Deck stats:** your deck's win rate and record, ranked/casual and play/draw splits, and the last 10 games.
  - **What they're on:** the opponent's likely deck, your record against it, and every card they've played this game.
  - **Flood / screw meter:** lands seen against what your deck should give you, and the chance the next draw is a land.
  - **Game result:** a Victory or Defeat card for a few seconds after each game.
  - **Intermission:** a "be right back" card with your record, deck and rank climb.
- **Record** shows this session or today, with your win rate on the play and on the draw. **Recent games** shows the same split.
- **Every widget has a Show list**, so you can turn off anything another widget already shows.
- **Preview follows Settings** as you change a widget's choices.
- **Long decks scroll** instead of running off the bottom of the source (a 100-card Brawl deck, for example).

### Faster and lighter

- **Tracking a game uses about a quarter of the CPU it did**, with identical output.
- **The overlay and tray look for Arena far less often:** the overlay no longer starts a process every second to find it, and it no longer redraws every 5 seconds between games.
- **Live Scoreboard and Stream Kit** only rebuild their data when something changed, instead of re-reading your history on every poll.
- **Launch is quicker with a long history:** startup repairs check only games recorded since the last launch.
- **A smaller database:** raw console text is kept for 30 days instead of forever. Game timelines, replays and turn timings are unaffected. The first launch after updating compacts the database once.
- **Less work while Arena is closed**, and the Overview stops refreshing behind Live Scoreboard and Settings.

### Reset

- **Reset has its own page**, linked from Settings beside Database health. It lists what a reset deletes and what stays, and suggests a backup first.
- **Close MTG Arena before resetting**, so no match is left half recorded.
- A reset now also clears scry history, and your session record starts from zero without restarting the app.

### Buy on Paper

- TCGplayer links use Tapps Tracker's affiliate link, with a note saying so, and open TCGplayer's current Mass Entry page.

### Fixes

- **Dates no longer swap month and day** ([#51](https://github.com/pattont/MTGA-Tapps/issues/51)) when Windows' date format doesn't match how Arena writes its log. Games stored with swapped dates are repaired at the next launch.
- **Collection export finds more collections** ([#52](https://github.com/pattont/MTGA-Tapps/issues/52)), including for players with only Brawl or other singleton decks. A failed scan says what it saw.
- **Games that start with a Leyline** ([#55](https://github.com/pattont/MTGA-Tapps/issues/55)) replay from turn 1, and the Leyline no longer counts as a draw or a mulligan or adds a second "Turn 1" to the live log. Existing replays are fixed too.
- **Startup no longer fails on some non-English Windows** (German, for example) with "'NoneType' object has no attribute 'splitlines'".
- **Replays show hand cards revealed by Thoughtseize or Duress** from that moment on, even with Hindsight off. Hindsight now explains what it does.
- **Replay video export works in Firefox on Windows**, which failed with "Timestamps must be monotonically increasing". A new **Format** choice offers H.264 (plays everywhere) or VP9 (sharper in Chrome and Edge).
- Live Scoreboard's "with this deck" record counts the finished game while it's shown between games.

## 0.7.6

**A much better Deck Manager, a more accurate live log, and replay video export in Firefox.**

### Deck Manager

- **Compare two decks** side by side: shared cards, and the cards only one of them has.
- **Your record on every deck:** Ranked and Casual wins–losses, play/draw win rates and games played, on each tile, in the deck dialogs and in Compare. Renaming a deck in Arena keeps its record.
- **Arena decks open in a dialog** with their cards, Copy deck list, Buy on Paper, Back up, Move to collection and Move to trash.
- **Add deck** pastes a list straight into Arena. **Move to trash** backs decks up before removing them from Arena.
- **Favorites:** starred Arena decks get gold tiles in their own section, and you can star or unstar them from Deck Manager.
- **Last modified and last played dates** from Arena, with sorting by either.
- **Card lists grouped by type**, sorted by mana value, with mana costs.
- **Faster loading:** Load and Rescan use the deck list Arena already has in memory.
- **Tidier layout:** one toolbar, simpler **Exact copy** / **Deck list** badges, a collection filter on **Saved Locally**, and tag chips in **Deck Info**.
- Tiles show deck colors and the right art (click **Rescan Arena** once to fix old art).
- Dialogs no longer close when you click outside them.

### Dashboard and overlay

- **Session record in the overlay:** wins–losses and play/draw win rates at the foot of the panel (⚙ → Session record).
- **Deck pages show when you last played the deck.**
- **Overview Decks sort menu:** Most played, Recently played, Name, Win rate.
- **Replay list** pages 25 at a time, and every column sorts.
- The sidebar's bottom buttons stay on screen on short windows.
- Stream Kit mana costs match the in-game overlay.

### Replay video export

- **Works in Firefox**, which failed with a "timestamp of 0" error.
- **Shows the file size as it's made**, so long exports don't look stuck.

### Live log

- Combat damage names the creature that dealt it, and attacks name the planeswalker or battle instead of "[ID 406]".
- Spells whose targets are gone show `[fizzled]` at the right moment.
- Triggers print after the event that caused them, and abilities with costs chosen later print once.
- Newly shown: planeswalker-token abilities, delayed triggers, deathtouch and legend-rule deaths, surveil, Warp, manifest, copied spells and cards revealed from a hand.
- Cards are named instead of "CARDNAME" or "Card #205191".

### Fixes

- **Opponent Revealed Cards** now lists milled, discarded and exiled cards, for past games too.
- **Deck AI** no longer names decks with colors the opponent never showed.
- Arena's **Brawl** queue is labelled Brawl, and the **Competitive Brawl** filter finds your ranked Brawl games.
- Closing Arena no longer prints a "ConnectionResetError" traceback in the tracker's terminal.

## 0.7.5

### Updates

- In-app updates. The tracker checks GitHub Releases shortly after start and every six
  hours, downloads a new version in the background, verifies it against a signed
  manifest, then offers **Restart to update** in a dashboard banner, the sidebar and the
  tray menu. Nothing installs mid-game ("Install after this game" waits for it), and your
  game history is backed up to the data folder's `backups` first. **Settings → Updates**
  controls checking, downloading, and an opt-in automatic install that runs only while
  Arena is closed. Windows upgrades through the installer and macOS swaps the app in
  place; the portable Windows zip and source runs link to the release instead.
  **Install this release by hand; later releases update in place.**
- Database migrations now run one transaction each, so a failed migration rolls back
  only itself and is retried on the next launch.

### Buy on Paper

- New **Buy on Paper** button in Deck Finder, a saved deck in Deck Manager, and
  the top of a deck page, beside Copy Arena Deck. It prices every card and updates the total
  as you untick cards or boards you already own. Then choose TCGplayer, Card
  Kingdom or Mana Pool to open the list in that store. StarCityGames and
  CoolStuffInc are listed as coming soon. Arena-only cards are marked and left
  out.
- Each store prices the cart from its own list: TCGplayer market prices via
  Scryfall, and Card Kingdom's and Mana Pool's published price lists, which the
  tracker downloads at most once a day. The store list is also the store
  picker: it shows every store's total side by side, in alphabetical order,
  and marks the lowest among stores that price every card. Switching stores
  animates each price and the total to the new values. A store only ever shows
  its own prices: a card it doesn't list shows a dash and is left out of its
  total. TCGplayer is the default.
- Settings has a **Buy on Paper** switch after In-game overlay. It explains the
  store price downloads (about 120 MB a day at most, a summary of about 16 MB
  kept). Turning it off hides the button everywhere, stops downloads and
  deletes the saved price lists.
- Mana Pool links now carry Tapps Tracker's referral code, so choosing Mana
  Pool shows a note that buying there earns Tapps Tracker a small commission at
  no cost to you, which helps support its development. The other stores still
  open plain links.

### Stream Kit

- New **Settings → Streaming**: six widgets to add to OBS or Streamlabs as Browser
  sources. Pick the options, copy a link and paste it in. Widgets are transparent,
  appear only when there's something to show, and **Preview** shows them with sample
  data. Nothing runs unless a widget is open, so it costs nothing if you don't stream.
- **Full overlay**: the in-game overlay as one source, with the sideboard beside or
  below it and the overlay's background slider.
- **Deck tracker**: copies left and next-draw odds for each card.
- **Session record**: wins, losses, win rate, rank, and today's record with this deck.
- **Recent games**: today's games under the session record, from the last game only
  up to the last 25.
- **Matchup**: opponent, colors, likely deck, head-to-head, play or draw, Bo3 game.
- **Card spotlight**: a large image of each card as it's cast, for a few seconds.
- Thanks to MrNaosu for the idea.

### Deck Finder

- **Add to Arena** no longer stays greyed out after you free deck slots in
  Arena. Full slots are only known from the last time the tracker read Arena,
  so Deck Finder now shows that as a note and lets you click: the add reads
  Arena again and stops with the same message only if the slots really are
  full. Any Arena read, even one that stops early, now updates the saved status.

### Replay

- A pile of identical lands shows its count ("×2") centered just above the pile
  instead of in its lower corner, so it no longer lands on top of your hand.
  Any other badge of a card behind your hand is now hidden, in the replay and in
  exported videos.
- Creatures with flying hover just above the table, casting a soft shadow
  beside them. Flying tokens and creatures given a flying counter hover too.
- Summoning-sick creatures carry a purple "Zzz" badge above the card until
  they can attack or tap, and hovering one says so. New games use Arena's own
  flag, which already accounts for haste, including haste from other cards.
  Older games estimate it from when each creature entered and whether it has
  haste printed, so haste given by another card can be missed there.
- A card you may cast from exile because of its own text sits beside your hand
  with a "From exile" chip, the way Arena shows it: Emrakul, the Exigent Doom
  and the rest of its cycle after they exile themselves from your hand, and
  Eternal Scourge or Squee wherever they were exiled from.
- Arena writes a very large update to its log as a summary with no details.
  A card cast during one used to show up later as an unknown face-down card
  while its old copy stayed in exile. It now returns from exile as itself, just
  before it is first used, and the replay's notes (hover the Recorded badge)
  mention the gap. Earlier games are fixed too.
- The "inferred" tag under a face-down card reads normally instead of
  mirrored.
- A card that also had a token copy made of it during the game (Emrakul, the
  Exigent Doom copied by Three Steps Ahead) shows its own art, not a token's
  from the same set.
- Exported videos end on the same Victory / Defeat card as the replay, with
  final life totals, turns and length, and no frame shows the previous action.
- The export dialog gives its file size as an upper limit and says the
  browser's encoder decides the final size. Firefox keeps its own quality
  whatever the Quality setting, so its files can be much smaller than the
  estimate. The finished export now names its codec (H.264 or VP9).
- Tokens created attacking (Mobilize's Warriors) appear as the tokens they are,
  instead of face-down "inferred" cards attacking from nowhere.
- Tokens show their own token art. They used to show whichever card shared the
  token's number in its set: a Mobilize Warrior showed Furious Forebear, a Pest
  showed Ascendant Dustspeaker.
- Every card that exiles something "until this leaves the battlefield"
  (Banishing Light, Sheltered by Ghosts, Deep-Cavern Bat, Perilous Snare,
  Solitary Cell and the rest) now keeps what it exiled tucked under it. It
  used to work only when Arena still held the exiling trigger, which was
  rarely: most exiles landed in the exile pile. Earlier games are fixed too.
- A card put onto the battlefield together with its own enters trigger
  (Repurposing Bay fetching Pinnacle Starcage) no longer appears from nowhere
  with an "inferred" outline, and a land play Arena reports twice no longer
  moves the land again. Earlier games are fixed too.
- A noncreature artifact or enchantment that has exiled more than two cards
  (Pinnacle Starcage can take a whole board) shows them as a neat pile with an
  "N under" badge on its corner instead of a tall fan; hover the card to see
  them all. One or two cards, and anything under a creature, still fan out.
- Identical tokens and lands stack in one slot, the rest showing as edges under
  the top one with a ×N count, so a board of Spirits, Treasures or Mountains
  fits the table. Tapped ones stack apart from untapped ones.
- The same ability triggering several times in a row shows as one stack card
  with a bold ×N count and the copies fanned behind it (three Belladonna Took
  triggers are one card, not three).
- Attack arrows point at the planeswalker being attacked instead of the player,
  at full brightness. Arrows for effects on your own side (a trigger handing
  out counters) are dimmed, so the ones aimed at the opponent stand out.
- Arrows from a spell on the stack start at its card. With only a card or two
  on the stack they used to start in empty space above it.
- Stepping through a spell resolving while paused no longer bumps its card up
  half a card and back down when it was the only thing on the stack.
- Dragging the replay's position bar can no longer lift it off its track: the
  browser used to start a drag-and-drop, then the playhead jumped somewhere
  else. A drag the browser interrupts now stays where it was dragged to.
- A resolved ability's card and its effects leave the table when play moves to
  the next step, so combat damage no longer shows the last trigger as
  "Resolved".
- A tapped card's power/toughness and counter chips stay above and below it
  instead of running into the cards beside it.
- Every counter shows its name and count ("plan ×1", "oil ×3"), never a number
  like "counter_211".

### Deck page

- The Save to collection button beside Copy Arena Deck is gone. Save decks from
  Deck Finder or Deck Manager instead.

### Live Scoreboard

- Today's Games shows each result as a filled W, L or D square and marks each game with
  a small teal Play or purple Draw tag beside the deck name.

### Dashboard

- **A run of lands is no longer flood by itself.** Four lands in a row is about a 1 in 5
  chance over 15 draws and 2 in 5 over 36, so long games were marked Flood with a normal
  land count. Flood now comes from the land count against your decklist. A run of lands
  (or six lands in eight draws) is flagged only when it was unlikely for that many draws,
  and shows as its own dashed **Land streak** label unless the game also saw more lands
  than expected, in which case it backs up the Flood. The game page explains the
  streak's odds and the land count beside it.
- In Deck Finder, hovering a card in the selected deck shows the card's image, so
  you can size up a card before adding the deck. Images load only on hover.
- A pink Buy me a coffee button sits below Deck Manager in the sidebar, for anyone who
  wants to support the tracker. It opens the Buy Me a Coffee page in your browser.
- The Sessions table has a Play / Draw column before Win Rate, counting the games you
  were on the play (teal) and on the draw (purple).
- A session now also ends after a long break: a match that starts four hours or more
  after your last game opens a new session, so leaving the app running for days no longer
  piles every night's games into one record. Settings → Sessions sets the break (1 to 12
  hours, or only when the app opens). A Best-of-3 match always stays in one session.
- Settings is laid out in groups instead of one long column: a Tracker card (games
  captured, last game, version, Deck AI, file locations), then **General** (Startup,
  Sessions, Updates), **Features** (In-game overlay, Buy on Paper, Deck AI, Deck Finder
  Creators), **Streaming** and **Your data** (Backup & restore, Export MTGA Collection),
  in columns that stack on narrow windows. Each card's title shows its state (Up to
  date, 4 h break, 10 creators), and the overlay, Buy on Paper and Deck AI turn on and
  off with a switch there. Database Health is now a link beside the database path.
- Export MTGA Collection lists its four file formats (Moxfield, Archidekt, card list,
  JSON) as choices with a line on what each is for, and has one **Export collection**
  button that lights up once you pick one.
- Export MTGA Collection stays disabled until the tracker has recorded a game, and says
  why: the scan finds your collection by the cards it has seen you play, so before the
  first game it could only fail.

### Deck AI

- Grok is now a Deck AI provider: pick **xAI (Grok)** in Settings → Deck AI and paste
  an xAI API key. Its default model skips hidden reasoning, so each identification
  stays a small request.
- The Model field is now a dropdown of the models your key can use, loaded from the
  provider when you open Settings or enter a key. A link beside it opens the
  provider's own model page. If the list can't load, you can still type a model name.
- Deck AI turns on and off with a switch beside its title instead of a checkbox.
- Providers are labelled **OpenAI (ChatGPT)**, **Anthropic (Claude)**,
  **Google (Gemini)** and **xAI (Grok)**.
- New default models: GPT-6 Luna for OpenAI, Claude Haiku 5.5 for Anthropic and
  Gemini 3.5 Flash-Lite for Google. The old Gemini 2.0 Flash default has been shut
  down and Claude 3.5 Haiku is no longer offered, so Deck AI with either had stopped
  naming decks; GPT-4o mini shuts down in January 2027. If you never picked a model,
  you move to the new default automatically. A model you chose yourself is kept.

### Fixes

- An opponent's draw could be logged as yours ("You: drew a card"), counted in your
  draws and shown as an unknown card in your hand in the replay. Arena had reused the
  id of an ability you started and then cancelled, and the tracker still remembered
  that ability under it. Replays of games already recorded this way now give the
  draw back to the opponent, so the blank card no longer sits in your hand.
- In replays of games where you mulliganed, your hand count ran one card short all
  game: the card you put on the bottom was never dealt into the opening hand. It now
  is, and leaves for the bottom of your library on turn 1.
- Replays of games with cards from a brand-new set could show some cards (lands
  included) as plain name-only frames. Scryfall doesn't know a new set's cards by
  their Arena id yet, so each one fell back to a name search, which Scryfall limits
  to two a second. The replay asked faster than that, Scryfall locked it out for a
  minute, and those cards never tried again. Replays now ask by set and number
  first (the exact printing, so basic lands show the art you saw in Arena), pace
  name searches to Scryfall's limit, and retry a card after a lockout.
- The in-game overlay could outlive the tracker: after the tracker crashed, was
  ended from Task Manager, or was uninstalled, the overlay kept showing over Arena
  until the next restart. The overlay now quits on its own a few seconds after the
  tracker that started it is gone, and the Windows uninstaller stops both before
  removing their files.
- When Windows Smart App Control blocks the overlay (error 4551), Settings and the
  tracker menu now say so instead of showing the raw Windows error.
- Collection export counted Alchemy-rebalanced cards twice: since Arena reverted
  its rebalances on 22 September 2026, cards such as Orcish Bowmasters exported
  as 8 copies instead of 4. Arena gives you the rebalanced version of every card
  you own, so the collection lists both; the export now counts the pair once.
- Collection export always failed in the macOS app right after the administrator
  password prompt. The app started its memory-scan helper with a Python option the
  packaged app doesn't accept; it now uses a flag of its own. Running from source
  was unaffected. Thanks to @marcosswald for finding and fixing this (#34).

## 0.7.1

### Replay

- Export video no longer fails with "decoderConfig is null" in browsers whose
  H.264 encoder leaves out the stream description (seen in Firefox on Windows);
  such browsers now export VP9 in the MP4 instead.
- When two creatures damage each other (a fight), each arrow keeps its own lane in
  its player's color, and arrows stop beside a card's damage number instead of
  covering it.
- Every interaction shows on the table while its action lasts. A spell or ability
  that resolved stays in the stack preview, and arrows run from it (or from the
  permanent that acted) to everything it hit.
- Players: damage and life changes appear at that player's side of the table and
  beside their life total, red for a loss and green for a gain, so Lightning Helix
  shows −3 on its target and +3 for its caster.
- Removal: a destroyed, dying, exiled, bounced or sacrificed permanent stays in its
  spot, dimmed and labelled (Destroyed, Died, Exiled, Returned to hand, Sacrificed),
  until the next action, then moves to where it went. Countered and fizzled spells
  stay stamped in the stack preview, with an arrow from the counterspell.
- Smaller effects: counters and power/toughness changes pop up on the card (+2/+2,
  −1/−1, +3/+0), and cards tapped by a spell, discarded or milled are marked.
- New recordings note which card caused each removal, so replays draw it from the
  right source even when several effects resolve together.
- Multiversal Passage shows the basic land type chosen for it: a chip in that land's
  color in the replay, and "played [Multiversal Passage (Land)] as a Mountain" in
  the tracker log.

### Live Scoreboard

- Today's Games shows a one-letter W/L result pill (the full result on hover), leaving
  more room for deck names.

### Deck Finder

- YouTube: complete lists are found even when a creator omits the Deck/Decklist
  heading.
- TCGPlayer: creator decks (such as Arne Huschenbeth's) load again; TCGPlayer
  retired the listing they came from, which failed with a 404.

### Dashboard

- Fewer background requests: Deck Finder checks Arena's status only while a deck
  is open and reads your collections only when the collection picker opens. Deck
  Manager, Deck Finder and the Overview stop refreshing in a background tab and
  catch up as soon as you return. The tracker no longer loads the Arena transfer
  library until a transfer starts.

## 0.7.0

### Replay (beta)

- A new teal **Replay** tile lists recent games, and each plays back on a 3D table
  with real card images: both hands, libraries, graveyards, exile, the stack with
  targeting arrows, life totals and an action log. A scrub bar segmented by turn
  offers play, step, skip/go to turn, speed and keyboard shortcuts. Playback starts
  at turn 1 with opening hands dealt and ends on a Victory/Defeat/Draw screen with
  the reason, final life totals and game length.
- **Watch replay** appears on Game Detail, Recent Games, All Games, deck and opponent
  histories and the Live Scoreboard; the console prints a replay link after each saved
  game, and each Game Detail timeline time opens the replay at that moment.
- Games already in the database replay as **Reconstructed** from their event log
  (approximate). Games tracked from this release on are **Recorded**, with taps,
  counters, tokens, blocks, attachments and hidden-card counts captured exactly.
- The table shows power/toughness badges (gold when changed), planeswalker loyalty,
  counter chips, real token art, a gold chip on Brawl commanders, and equipment,
  auras and cards exiled under a permanent fanned behind their host. Felt and sleeve
  colors are selectable.
- **Export video** renders a replay to MP4 in the browser (nothing is uploaded), up to
  Full HD, with an optional action log beside the table and a quality setting with a
  size estimate. Replay needs a tablet-width window and WebGL.
- The table is larger and framed like Arena, and cards are sharper on 1080p/1440p
  screens. The opponent's hand is larger on tall high-resolution screens, and both
  hands stay on screen and draw over the library beside them. Scroll over the table to zoom toward the pointer (up to 4x), drag to pan,
  and press `+`/`-`/`0` or Reset zoom; zoomed cards render at full resolution.
- Damage shows as red badges ("−6") on every permanent a spell or attack hit, and
  attack, block and target highlights glow on the felt. Cards castable from outside
  the hand (flashback, escape, disturb, harmonize, plotted) sit beside their owner's
  hand, labelled.

### Deck Manager (beta)

- A new **Deck Manager** page keeps every decklist with revisions, notes and tags in
  named, collapsible collections (Unsorted opens first), with search, sorting, status
  filters, mana-color pips, Trash and permanent deletion. Lists you save or submit in
  Arena are captured from the log automatically.
- **Direct Arena transfers** on Apple Silicon Macs and 64-bit Windows: load Arena's
  decks, back up one, a selection or all of them, move decks out of Arena into a chosen
  collection to free slots, and restore them later. Every transfer is journaled,
  verified and shows progress; bulk jobs can be stopped safely, and an interrupted
  transfer gets a read-only reconcile step instead of a retry. Arena's Decks screen
  redraws afterwards and selects and scrolls to the new deck. Deck Manager only touches
  Arena when asked, never during a game, and refuses Arena builds it hasn't checked.
- **Add to Arena** sends saved text decks through Arena's own importer, and
  **Copy deck list** copies Arena import text with exact printings.
- Tracker backups include the deck library and collections; merging keeps revisions,
  and resetting game data keeps saved decks.

### Deck Finder

- **Add to Arena** sends a found deck straight into Arena with its name, format and
  deck art; **Save to collection** files it in Deck Manager through a searchable
  picker. Doing both keeps one saved entry.
- **YouTube creators**: Hello Good Game (HGG) and Sloth by default, more in Settings.
  Lists come from the latest 15 video descriptions without a login or API key.
- Colored provider cards fit all seven sites on one row, and a larger selected-deck
  panel shows the full list with sideboard, commander and companion sections.
  Opening Deck Finder is faster: scrapers load on first use.

### Dashboard

- Decks, All Games and Sessions have numbered pages, first/last controls and Go to
  page. The Decks table and Sessions include the full history, with no row caps.
- Win Rate Trend has its own range selector (a day; 7/30/60/90 days; all time; or the
  last 10/25/50/100 games), with the range's average, low and high and its game count.
- Live Scoreboard has a tidier header and compact replay icons in Today's Games.
- Pages load faster: built files are cached and connections are reused, and the
  mana-symbol font is much smaller.

### Fixes

- Match results never infer a winner from a partial status update or stale life
  totals, and empty-library losses are recognized.
- 0-power creatures (such as Exhibition Tidecaller, a 0/2) show and print their stats.
- The console no longer logs a card returned from the graveyard to the battlefield as
  "returned to hand".
- Reconstructed replays use Arena's card database for opponent cards seen only by name,
  create tokens from abilities that make them, cast flashback spells from the graveyard,
  and keep transforming cards (Esper Origins) as the same card on their back face.
- Windows: Deck Manager messages no longer show garbled apostrophes, and Deck Finder
  runs on Python 3.9 again.
- Deck Finder loads Moxfield and AetherHub again where Cloudflare refused the
  connection, and Add to Arena accepts a card's other name (such as "Kavaero,
  Mind-Bitten" for "Superior Spider-Man"). When Arena's importer returns a different
  list, the message names the cards that differ.
- A deck added or restored through Deck Manager no longer appears twice in the library.
- When Arena isn't on its Decks screen, Deck Manager and Deck Finder say so plainly.
- Deck Manager shows Arena's formats readably ("Historic Brawl"), and its dialogs no
  longer close from a stray click or drag outside them.

## 0.6.5.3

### Fixes

- Competitive Brawl ranked matches now count toward the Constructed Ranked
  lifetime and season match stats, including wins, losses, win rate, and streaks.
  Their constructed rank changes already appeared in the chart; the stats now
  use the same ranked queue.

## 0.6.5.2

### Fixes

- Brawl games now show the opponent commander's full color identity in Recent
  Games, All Games, Game Detail, and the opponent-color summary. Immediate
  concessions and short games no longer depend on which cards were played,
  when the commander's identity is available in the local card database.

## 0.6.5.1

### Fixes

- Fixed an empty console window flashing above other applications every few
  seconds on Windows. The periodic overlay status check now runs `tasklist`
  without creating a visible window.

## 0.6.5

### Startup reliability

- Added independent **Start with Windows/macOS** and **Open dashboard on
  launch** switches above **In-game overlay** in Settings. Installed apps can
  register per-user login startup while remaining in the system tray or menu
  bar, and automatic browser opening can be disabled without stopping
  tracking. The existing `--no-browser` flag remains a one-run override.
- Windows uses the current user's Run entry and removes it during uninstall;
  macOS uses an app-owned user LaunchAgent. Source checkouts register their
  current virtual environment so the same controls remain available in development.

### Fixes

- Future Arena events no longer require a tracker update to avoid being
  mislabeled. Unknown event IDs from the active match room, EventLanding, or
  the outgoing `EventSetDeckV3` request are preserved as authoritative and humanized for display;
  deck edits, generic deck attributes, and command-zone inference cannot
  replace them. Generic identifiers such as `Constructed_Event_2026` and new
  date-suffixed event names also appear under the dashboard's **Events** filter,
  and a migration repairs existing rows that were stored as Standard or Brawl.
- Fixed Restore successfully replacing the database but reporting zero games
  immediately afterward. Migrated snapshots are now checkpointed and returned
  to single-file journal mode before the swap, so the first read-only summary
  can open them without waiting for SQLite to recreate WAL sidecars.
- Fixed Powered Cube matches being stored as generic Draft or even Brawl when
  Arena supplied `CubeDraft_Powered_*` as both the queue and event name. Cube
  event IDs now outrank deck attributes and command-zone inference, display as
  **Powered Cube**, and a migration repairs affected stored matches.
- Fixed Recent Games, All Games, and opponent history repainting older draft
  games with the colors of the newest revision sharing that deck name. Game
  rows now derive colors from their own submitted `game_deck_cards` snapshot.
- Prevented duplicate tracker processes on Windows and macOS. The unified
  launcher now acquires an OS-owned single-instance guard before starting the
  tracker, dashboard, or tray; a second manual launch reports that Tapps
  Tracker is already running, while a duplicate login launch exits quietly.
  Crashes release the guard automatically, and Deck Finder remains independently
  launchable from the running app.
- Fixed macOS overlay and app builds failing with `npm: command not found`
  when Node is installed through nvm but the build runs from a noninteractive
  shell. The shell build scripts now load the configured nvm default and
  validate the required Node 18+ toolchain before building.
- Fixed the macOS 27 overlay disappearing as soon as it starts. The newer
  `lsappinfo` output can include extra properties or return no frontmost app;
  the overlay now reads the foreground application from macOS's native
  `NSWorkspace` API instead of deciding Arena is never in front and hiding.
- Fixed the Settings page changing the overlay to **off** shortly after a
  tracker restart when an existing overlay singleton handled the new launch.
  The tracker now recognizes that existing process, and only an explicit
  **Quit overlay** action disables future automatic launches.
- Fixed the overlay settings getting an unnecessary vertical scrollbar when
  opened beside the minimal rail. The flyout now receives the full window
  height after the rail's display scaling is removed.
- macOS app bundles now identify themselves to the system and menu-bar
  managers as **Tapps Tracker** and declare their menu-bar-only activation
  policy. The bundle filename, executable name and identifier remain stable
  for upgrades. A new `scripts/build_macos_app.sh --fast` path makes it easier
  to test current source with that native identity; direct terminal launches
  remain Python processes.

## 0.6.4

### Backup & restore

Everything the tracker knows in one file. **Settings → Backup & restore**
writes a `.tappsbackup` and restores, merges or deletes one — made for the
week away from home: back up on the desktop, restore on the laptop, play,
then bring the week's games back.

- **What a backup holds.** A consistent snapshot of the game database
  (taken with SQLite's own backup API, with the raw-payload diagnostics
  buffer left out, then compressed — about 15 MB for a thousand games),
  `settings.json`, your Deck Finder creators and the overlay's
  preferences. **Include API keys** (on by default) decides whether the
  Deck AI key travels in the file.
- **The backup folder.** Any folder works, and the card offers the Google
  Drive, iCloud Drive, Dropbox and OneDrive folders it finds on this
  machine as chips — a chip fills the path in, **Set** remembers it, and
  nothing is created on disk until the first backup lands there. Choose
  one a sync client mirrors and the file turns up on your other computer
  by itself; nothing in the tracker talks to any cloud service.
- **Restore** says what it would do before it does anything — *adds 7
  games this computer does not have*, or *would drop 12 games recorded
  here that the backup lacks*, which needs `REPLACE` typed — then pauses
  the tracker, saves a copy of the current state (an **Undo** button puts
  it straight back), brings the snapshot up to this build's schema, swaps
  it in, and restores your settings while keeping this computer's own
  dashboard port, window size and backup folder. A backup written by a
  newer tracker is refused, with the reason.
- **Merge** is for history recorded on two computers: it adds a backup's
  games to the ones already here and removes nothing, so one more backup
  afterwards holds everything. Games, sessions and matches can never
  collide between machines — their ids come from the tracker session that
  recorded them — so a merge is a plain union; cards are matched by name,
  and merging the same backup twice adds nothing.
- **Backup Files** lists what is in the folder (date, computer, games,
  newest game, size) with **Open location**, **Restore**, **Merge** and a
  red **×** on each. Restore, merge and delete all ask first, naming the
  file and what will happen; only files inside your backup folder can be
  deleted from the card. The field below does the same for a file anywhere
  else on disk.
- Windows: the database swap waits out a file the system still has open
  instead of failing, and never lands a restored database beside the old
  one's write-ahead log.
- From a terminal: `python -m mtga_tracker.backup
  export|inspect|restore|merge|delete|list|folders`.

Automatic backups after each session, and Google Drive over its own API for
machines with no sync client, are the next steps
([remaining work](docs/plans/INDEX.md#smaller-follow-ups)).

### Fixes

- **The Live Scoreboard's color pips never lit.** The tracker's play events
  carry the display name the timeline prints — `Mountain (Land)`,
  `Smaug the Magnificent (Creature 6/6)` — and the scoreboard looked that
  whole string up for its colors, which no card database matches, so both
  players' pips stayed blank for the entire game (the archetype guess,
  which matches cards differently, still worked). Colors are now looked up
  by the bare card name, and a basic land lights the pips on turn one
  again.

### Docs

- README, Quick Start, agent guidance and the log, card-database and scry
  references reconciled with the implementation: the README lists current
  features and reference guides only. The completed release and overlay
  plans are replaced by [the release guide](docs/RELEASING.md) and
  [the overlay guide](overlay/README.md), unfinished plans keep only their
  remaining work behind [an index](docs/plans/INDEX.md), and the Linux plan
  gained discovery, desktop, packaging and real-system validation gates.

## 0.6.3

### In-game overlay

- The opponent panel keeps card names colored by type and drops the category
  headings. Hovering shows just the card image.
- The opponent rail starts with Library, Lands, Hand and Graveyard. Bar and
  Minimal start with Deck, Opponent, Turn and Land. Settings shows the new
  layouts and explains how to customize each rail.

A small always-on-top window beside Arena that shows the library the tracker
knows and the odds of what you draw next. It is on from the first launch,
docked to the left edge; turn it off from **Settings → In-game overlay** or
the menu bar's **Stop Overlay**.

- **The rail.** A slim strip docked to the left or right screen edge (or
  floating) with the app's card mark at the top and three cells — **Turn**,
  **Land** (the chance your next draw is a land) and **Deck** (cards left of
  the deck, with a bar that turns yellow once half the deck is gone and red
  under 15 cards) — plus an arrow that opens the panel and a ⚙ that opens
  the settings beside the rail, without unfolding the panel. When the tracker isn't reachable the card mark greys out and
  carries a warning badge with the reason. The card mark is a vector
  drawing, sharp at any size and display scale.
- **The panel.** The full decklist, one row per card: name over mana cost on
  the left, copies left over next-draw odds centred in a darker band on the
  right. Hover a row for the card itself, beside the panel and nearly the
  width of the gutter, with the odds of drawing it next, within 2 and
  within 3 under the image; the row lights up while the cursor is on it
  and the card goes the moment it leaves — no clicking (the overlay never
  takes focus, so the shell watches the real cursor and tells the page
  where it is). Lands fold into one
  row that opens to indented Basic / Nonbasic rows; in Brawl, drawn
  singletons collapse into a Drawn group; a Sideboard row lists what is
  boarded. Above the list: land-drop odds for the next one, two and three
  draws, and a Play/Draw pill. Sort by odds, mana value or name; toggle
  card names in their colour. Odds are whole percentages. The final library
  stays up through Arena's results screen, marked **FINAL**, and clears
  when you leave it.
- **On, off, pinned.** The arrow (or the hotkey) turns the panel on; its
  chevron turns it off; the pin holds it out. It starts pinned: an opened
  panel stays until you unpin it. Unpinned, the rail is the folded panel:
  hovering the rail unfolds it, and it folds back once the cursor has been
  off it for the return delay. Off, the rail is just a rail. All three are
  remembered game to game and across launches. Between games the panel folds away; a pinned one comes straight
  back when the next game starts.
- **Where it lives.** Only while Arena is running, on Arena's screen — over
  a fullscreen Arena too on macOS — and it steps aside while Arena isn't the
  front window. Flush with the screen edge, with a few pixels of plain
  ground between the text and the edge; drag it up or down the edge and it
  snaps back flush the moment you let go. Windows: exclusive-fullscreen
  covers every overlay; use windowed or borderless.
- **Look and settings** (the ⚙ menu, which opens beside the panel or the
  rail — never over the decklist): a charcoal tint with hairlines between
  rows and no box border. **Scale** from 50 % to 200 %; **Rail opacity**
  (default 90 %) and **Panel opacity** (default 80 %), which drive only the
  tint — text is always solid; **Max panel height** in pixels (default
  800, always capped by the screen; the list scrolls inside); dock;
  click-through; density; the hotkeys — `Alt+Shift+T` / `⌥⇧T` toggles the
  panel, `Alt+Shift+H` / `⌥⇧H` hides the overlay — and a **Restore
  defaults** button that puts every preference back (the window's position
  and the panel's on/pinned state stay).
- **From the tracker.** The Settings page shows one card — *Overlay is on*
  / *Overlay is off*, one sentence, and a **Turn on** / **Turn off** button
  — over the hotkeys; off means nothing runs and nothing starts with the
  tracker until it is turned on again. The menu bar shows an *Overlay: Running / Stopped* line under
  the tracker's, with Start/Stop Overlay and Overlay Settings in their own
  section; the overlay adds no menu-bar icon of its own.
- **Works in every game, tracked or not.** Jump In, Midweek Magic,
  Welcome Deck Duels and practice games against Sparky stay out of your
  stats as before, but the overlay follows them like any other game — the
  library and the odds are just as useful there. (The tracker's live row,
  which the overlay and the Live Scoreboard read, is kept current during
  those games; nothing from them is saved as history.)
- **What it reads and what it costs.** A separate native app (Tauri v2, a
  Preact page, about 5 MB) shipped inside the tracker. It polls this
  tracker's local `GET /api/overlay` three times a second during a game and
  loads card images from Scryfall on hover — nothing else, and never the
  game itself. An unchanged poll is one indexed read on a kept-open
  connection (about 0.05 ms); the tracker reads Arena's log four times a
  second and a check with nothing new costs about 0.01 ms.
- **Building from source** needs Rust: `scripts/build_overlay.sh` (or
  `.ps1`); `--fast` makes an incremental iteration build in seconds.
  Release builds include the overlay.
- **`GET /api/overlay`**: the library the tracker knows (deck minus what has
  left it, from the kept opening hand on), per-card hypergeometric odds,
  land-drop odds, format, opponent, turn, play/draw and the head-to-head
  record — with an ETag so unchanged states answer 304.

### New

- **Scry is tracked.** Every scry is counted per seat — how many scries,
  how many cards they looked at, and how many went to the top vs the
  bottom — for both you and the opponent (Arena lists the card ids even
  when the opponent's cards stay hidden). The timeline line says what
  actually happened instead of a bare "scried": `You: scried 2 — kept
  [Opt] on top, bottomed [Plains]` (the opponent's reads `scried 2 — 1
  top, 1 bottom`), with its own **Scry** badge in the game timeline and
  the Live Feed. The game page and the deck page get a **Scry** group in
  Combat & Resources, under Cards: Scried, Cards scried, Scried Top and
  Scried Bottom, the last two with their share of everything scried
  alongside ("1 (33%)"); Removal moves to lead the next column so the four
  columns stay close to even. Which cards were kept or bottomed is recorded
  per scry but not shown yet. Historical games get their scry count back
  from their timelines (the old lines carry no amounts, so their card
  totals stay blank). Surveil is not yet counted.
- Recent Games, its Bo3 match rows, and Sessions load 30 rows instead of
  25, so the tables' 15-a-page paging shows two full pages.
- **Wins vs Losses** on the Overview gets an **Avg Game Time** column, and
  its blurb (and the empty-state notes on the game and deck pages) no
  longer talk about "telemetry" or what early tracker versions did not
  record.
- The Deck AI description on the Settings page is three sentences instead
  of a wall.

### Fixes

- **The Live Scoreboard lost the previous game at midnight.** Its "today's
  games" list went by calendar day, so a game played at 23:58 had no
  outcome and no record at 00:05 and the Previous Game chip went blank. The
  list now also carries the current tracker session's games and always the
  most recent finished game.
- **"Card #N" rows that never resolve.** A draw could be recorded against an
  ability object standing in for the drawn card, so the deck stats kept a
  `Card #1156`-style row no card database could ever name, and Database
  Health flagged it forever as a manual UNKNOWN_CARD_LABEL. The draw is
  still counted but no longer recorded under a placeholder (a diagnostic
  line says what was seen), and the audit now asks Arena's card database
  whether N is a card at all: ids that are not become repairable, and
  `db_audit --repair` removes those rows. Placeholders for real cards the
  local database has not learned yet still heal themselves on a later
  launch.
- **A stray "OperationalError: unable to open database file" on the Live
  Scoreboard.** A read-only open of the database can lose a race with the
  tracker's own WAL checkpoint, and a Mac app launched from Finder starts
  with only 256 open files for Qt, the dashboard's per-request connections
  and the browser's sockets to share — SQLite reports both as the same
  unhelpful message. Read-only opens now retry once, the app lifts its
  open-file limit at startup, and a failure that survives the retry is
  written to `data/logs/dashboard-errors.log` with the file, WAL and
  descriptor state that explains it.
- **Windows: the tray menu could hide Quit under the taskbar.** A
  right-click on the tray icon opened the menu downward from a cursor at
  the very bottom of the screen. The menu now opens upward (and leftward
  at the right edge) whenever it would not fit.
- **A blank deck-art tile.** The signature-card tile only showed its
  type-colored frame after both art requests had *reported* failure; a
  Scryfall image request that stalls or answers 503 without the browser
  ever raising an error left an empty box with no art and no frame. The
  frame is now the tile's base layer and the art fades in over it once it
  has actually loaded; a request that has neither loaded nor failed after
  six seconds is treated as failed and the by-name fallback is tried.
- **The packaged app's Deck Finder page was blank.** The installed tracker
  did not carry the deck-site modules the Deck Finder loads at runtime
  (only the terminal Deck Finder analysis did), so the dashboard was
  offered no sites and drew an empty page. The installers now include
  them — the build refuses to package a tracker whose Deck Finder would
  have no sites — and if no site can be loaded the page says so, with the
  reason, instead of showing nothing.
- **Windows: the paths on the Settings page could not be opened.** Log DB
  and the other paths hid the username as `~\AppData\...`, which Explorer
  does not understand. They now read `%USERPROFILE%\AppData\...`, which
  still hides the username and pastes straight into Explorer's address bar
  or a Run box.
- **Windows: upgrading left old files in the install folder.** The
  installer only ever added and replaced files, so a program an earlier
  version shipped and the new one does not — `MTGA Deck Downloader.exe`,
  now folded into the tracker — stayed behind, and so did anything stale
  in the bundled runtime folder. Setup now clears `_internal` and that
  executable before installing. Tracked games and settings live outside
  the install folder and are untouched. (Unpacking the zip over an older
  extraction keeps old files the same way; unpack it into a fresh folder.)

### Housekeeping

- **One executable.** The Deck Finder terminal tool no longer ships as a
  second program (`MTGA Deck Downloader`) beside the tracker — on Windows
  that put two `.exe`s at the top of the install folder, and a PyInstaller
  program cannot simply be moved into a subfolder the way the overlay's
  self-contained binary was. It is now a mode of the tracker itself:
  `MTGA Tracker --deck-finder` runs the same terminal UI, which is what
  the dashboard's Deck Finder page launches in a terminal window. The
  install folder is `MTGA Tracker.exe` plus `_internal`, and the download
  is a little smaller for not carrying the second copy.
- **Fewer "unknown log entry" diagnostics.** Arena's ordinary client
  chatter — its own requests (`==> GetFormats …`), the server's answers,
  scene changes, and the connection and startup notes — is now named for
  what it is instead of landing in `mtga_tracker_unhandled_annotations.log`
  and the raw-payload archive on every launch (dozens of entries per
  session, hundreds over a day of tab-switching). Nothing about tracking
  changes: every line was and is still processed; the diagnostic file now
  holds only things the tracker has genuinely never seen. The archive gets
  cleaned up too: a one-time pass drops the chatter already stored (then
  compacts the file), and from now on archived payloads are kept for 30
  days — it is a diagnostics buffer, nothing reads it back after that.
- tappstracker.com rebuilds itself whenever this changelog changes on
  `main`.

### Docs

- Plans for [Linux support](docs/plans/linux_implementation.md) (Arena
  under Steam/Proton or Wine, phased so CI verifies it before a Linux
  desktop exists) and for [scry/surveil tracking](docs/plans/INDEX.md#smaller-follow-ups)
  (the scry half is shipped above).

## 0.6.2

### Windows installer — read this if Defender complains

Windows Defender has been quarantining `MTGA Tracker.exe` from the 0.6.1
installer as **Trojan:Win32/Wacatac.B!ml** (sometimes `.C!ml`). The tracker
is not malware; the `!ml` suffix marks a machine-learning *guess*, not a
match against anything known, and it fires on unsigned PyInstaller apps
constantly. The shape of this one is exactly what the heuristics distrust:
a freshly built, unsigned executable with no publisher that tails another
program's log, runs a local web server, launches helper processes, and — for
the collection exporter — reads Arena's memory.

This release does the two free things that help:

- **The PyInstaller bootloader is compiled from source** on the build
  machine instead of shipping the prebuilt one that every PyInstaller-packed
  trojan also ships, so the exe no longer shares those bytes with them.
- **Both executables carry a real version resource** (company, product,
  description, version) — an anonymous exe scores worse than a described
  one.

Signing the binaries is the only complete cure and it costs money every
year, so it is not happening for a free tool; each release is instead
submitted to Microsoft as a false positive, which clears that build within a
day or two. If Defender has already quarantined your install: **Windows
Security → Protection history → the Wacatac entry → Restore**, then **Allow
on device**, or reinstall after the verdict clears. Details in QUICKSTART.

### Performance

Measured on a ~1000-game database. Numbers are cold loads from the tracker
itself; a warm dashboard is faster still.

- **Overview: 803 ms → 227 ms** (about a quarter of the time). All Games and
  deck pages load in under half the time; the opponent page in about a fifth.
- **Refreshes between games answer in ~8 ms instead of recomputing
  everything.** Read endpoints are memoized against a fingerprint of the
  analytics tables; the tracker's heartbeat doesn't invalidate it, while a
  finished game, a saved note, or an AI archetype landing invalidates it
  immediately (60-second ceiling either way).
- How: six new indexes (participants by game/role/deck, deck cards by
  participant and zone, opening hands and draws by participant, games by
  match), one set-based draw-quality pass for the overview and All Games
  instead of one query per game, and a cached split-card name lookup for
  exports. Existing databases pick up the indexes at their next launch — a
  one-time build of about 0.3 s.

### New

- **Wildcards on the Overview**, beside the deck search: common, uncommon,
  rare, and mythic counts read from the inventory block Arena writes to its
  log at launch and on every event join (gold, gems, and vault progress are
  stored too). Nothing shows until the tracker has seen one.
- **Live Scoreboard shows your lifetime record against the opponent's
  commander** in Brawl, one line per commander, hidden until you've faced it.
- The menu-bar item is now **Live Scoreboard**, matching the page.

### Fixes

- **Opponent colour pips could stay blank until turn 7.** When Arena's card
  database wasn't readable at the moment the tracker built its colour index,
  the index was cached for the session with only cards from earlier games.
  It now keeps retrying Arena's layers until they answer, looks up unknown
  cards on demand, and basic lands light their colour on turn one.
- **The scoreboard's "Looks like…" guess could flip to an impossible
  archetype** (Gruul → Mono-Red after a Forest). Lands no longer count as
  evidence, and a guess whose colours contradict the table is dropped.
- **All Games flood/screw badges disagreed with the game page** for a couple
  dozen games — the list ignored ramped lands and the real land ratio. Both
  now use the same rules.
- **Profile and combat columns were blank for decks past the 40th.** The
  Decks table lists up to 100 decks but its combat telemetry stopped at 40,
  so players with many small decks saw dashes on rows with plenty of games.

### Docs

- README, Quick Start, and AGENTS refreshed; the in-game overlay plan
  rewritten for Tauri v2 with the rail/panel design mockup
  (the completed design is now documented in [the overlay guide](overlay/README.md)).
  The overlay itself shipped subsequently in 0.6.3.

## 0.6.1

- **Renamed to Tapps Tracker** everywhere you see it (menu bar, dashboard,
  window titles). App bundles, commands, and data folders are unchanged, so
  nothing moves on your machine.
- **Brawl: commanders everywhere.** Game pages open with a commander-vs-
  commander strip and the Opening Hand names your commander (hover for the
  card); deck pages use the commander as the deck's signature art, add a slim
  commander banner above the decklist, and list the Opponent Commanders you've
  faced with your record against each. The overview's Brawl section is always
  visible (own nav entry) with Best Commander and Toughest Opponent Commander
  boxes backed by card art.
- **Brawl: decklists include the commander.** Arena's submitted maindeck
  leaves the commander out, so a Brawl list now shows all of its cards; Arena
  exports gain a `Commander` section, and the commander's Games Seen is 100%
  — it is in the command zone every game. Scoreboard colors seed from the
  commander the moment it is revealed. (Brawl is recognized from Arena's
  match format, never from deck size.)
- **Fixed: Expected Lands used a flat 40% heuristic** on the game page and an
  older decklist version on the deck page. The game page now uses the
  decklist submitted for that game (or the deck's nearest one); the deck page
  uses the newest decklist's land ratio; the label says `est.` only when no
  decklist exists at all.
- **Draw Quality reworked.** Game page: Total Cards Drawn, Total Cards Seen,
  Lands Drawn, Lands Seen, Expected Lands, Longest Land Streak, Draw Status on
  one line, land percentages in the labels. The 8-draw-window and low-land-
  drought boxes are gone — the flood/screw evidence line already says it in
  words. Deck page shows per-game land averages with the share beside each
  label.
- **Opponent mulligans are tracked.** Arena reports mulligans for both seats;
  the game page Mulligans box reads You / Opp. Games tracked before this
  release show a dash for the opponent.
- **Bo3 matches count once** in opponent counts and the opponents list; the
  opponent page rolls each match into one expandable row with a Matches card.
  All Opponents is its own page with a back link, a search box that shows the
  count, and gold focus rings on every filter control.
- **Two-tier format filters** on Recent Games and All Games: family pills
  (Standard, Historic, Modern, Pioneer, Timeless, Limited, Brawl, Events) with
  fly-out queue and Bo1/Bo3 refinements. All Games drops the redundant format
  dropdown and search box, widens the deck picker, and shows 30 rows.
- **Deck AI transparency.** Settings, the Settings dialog, and the README now
  state exactly what the API key is used for: one small request per completed
  game, after the game ends, containing only the names of the cards your
  opponent revealed — never your deck, account, or log. Scoreboard colors and
  the mid-game deck label are computed locally and never use the key.
- Live Log is now **Live Scoreboard**; the scoreboard keeps the previous game
  up across reloads with a "Waiting for next match…" pill; Stop Tracking shows
  as stopped immediately; Deck Finder pills stay lit for the current results.
- **Fixed: blank opponent color pips** — the color index no longer caches an
  empty result when the analytics database is busy at startup, and it reads
  Arena's renamed Localizations table.
- Release workflow actions bumped to their Node 24 majors; `macos-debug.md`
  documents the macOS "icon shudders and quits" launch failure and its fix.

## 0.6.0

- **Live Scoreboard.** During a game the `/live` page shows your lifetime and
  today's record with the current deck, head-to-head record against the
  opponent, lands played per side, a ramp-aware draw-quality strip, a per-turn
  timer, your rank on ranked queues, and a best guess at the opponent's
  archetype from their revealed cards (matched locally against earlier
  identified games — no network). Between games the previous game's final
  scoreboard stays up with a Previous Game chip showing the result.
- **Opponents.** New Opponents section on the overview: your five most-faced
  opponents with records, plus your record by opponent color combination —
  and a searchable Opponents page listing everyone you've ever been paired
  against.
- **Fixed: a handful of games recorded you as your own opponent.** A
  migration cleans up the historical rows.
- **Removal accuracy overhaul.** Removal, wipe, bounce, and counter
  classification audited against the card pool: edicts count as removal,
  graveyard hate and hand disruption do not, land destruction is excluded,
  temporary exile counts, and conditional sweepers are judged by outcome (a
  board wipe only when they actually cleared the board). Three migrations
  recount every historical game; `docs/REMOVAL_CLASSIFICATION.md` records
  every ruling.
- Play/Draw and mulligan badges replace the old Mulligans column on Recent
  Games and All Games; All Games gains a Colors column; single gold focus
  rings on filter controls; consistent section spacing throughout.
- **Fixed:** stopping the tracker from the menu bar now flips the dashboard's
  tracker state to off immediately; the All Opponents page no longer errors
  on load.
- Restart the tracker after updating — migrations run at startup.

## 0.5.9.2

- **Fixed: exports could grab a deck instead of your collection.** Arena keeps
  deck objects in memory that look exactly like a collection block, and the
  scanner could return one (34 cards exported instead of thousands). Candidate
  blocks are now gathered across all of Arena's memory and the largest valid
  one wins; deck-sized blocks are rejected outright.
- **Fixed: missing set codes on non-default installs.** The export now finds
  Arena's card database via the install path Arena announces in its own log,
  so set codes fill in on any install location — and if the database still
  can't be found, the export says so instead of quietly shrinking.
- **New: Export for Archidekt.** A fourth export format whose Scryfall ID
  column removes all import ambiguity (Moxfield reads it too). IDs resolve
  through Scryfall's batch API with fallbacks for Arena's mismatched
  collector numbers (Alchemy sets, special prints), then cache locally so
  repeat exports are instant and offline.
- Card names no longer carry Arena's `<nobr>` markup in exports.

## 0.5.9.1

- **Fixed: collection export crashed on Windows** with "int() argument must
  be a string … not 'NoneType'". Windows reports the first memory region at
  address zero, which the scanner mishandled before reading a single byte —
  the export never worked on Windows until now. macOS was unaffected.
- **Release versions now come from the git tag** (setuptools-scm). The app,
  installers, and dashboard all derive their version from the `v*` tag the
  release was built from — no hand-edited version strings anywhere.

## 0.5.9

- **Ramped and searched lands now count in Lands Seen.** A land pulled from
  your library straight onto the battlefield — Lumbering Worldwagon fetching a
  basic, Cultivate, fetch lands, and the like — used to vanish from every land
  count because it was never "drawn." It now shows up in Total Lands Seen for
  both live games and, via a one-time backfill of your history, past ones.
- **Fetched lands no longer read as flood, but still protect against screw.**
  A land you searched out on purpose was not drawn against your will, so it is
  excluded from the flood side of the flood/screw math — ramp-heavy decks stop
  reading as flooded just for doing what they do. Screw keeps those lands,
  because a land you have (even a fetched one) is still mana in play and makes
  a mana-screw reading correctly less likely.
- **Export your MTGA collection** from the Settings page — three buttons
  (`.json`, `.csv`, `.txt`) that read your full card collection out of the
  running game and write a file you can import into Moxfield and similar
  sites. Arena must be running with the collection loaded (open the Decks
  tab once); on macOS an administrator prompt appears, since reading another
  app's memory needs elevated access. Anchors are derived automatically from
  your own tracked decklists — nothing to type — and a second export within
  a few minutes reuses the first scan (no repeat prompt). Extraction
  technique adapted from
  [NthPhantom10's MTGA-collection-exporter](https://github.com/NthPhantom10/MTGA-collection-exporter).

## 0.5.8

- **Live Log is now the Scoreboard** — the old Qt play-by-play window is
  replaced by a live page in the dashboard (`#/live`): a hero scoreboard with
  both life totals, color pips, and deck name, a friendly format chip, the turn
  and game clock, and Brawl commander art with hover previews. Below it, a Live
  Feed that renders through the exact same timeline component as the `/game`
  page (so it reads identically), the current game's play-by-play, a retained
  "Previous Game" between matches with a closing "Game ended" banner, a session
  rail (record, runtime, live/ready status), and a scrolling Today's Games list.
  The Qt window is now a buried debug fallback (`MTGA_TRACKER_QT_LOG=1`).
- **Deck Finder moved into the dashboard** — no more separate terminal window.
  Pick a site then a format, browse a per-site results table (win rates for
  untapped.gg, event placings for tournament sites, and so on), open any deck to
  export it to Arena or jump to the source, or hit "Surprise Me". Creator lists
  moved to the Settings page.
- **Settings is now a dashboard page** (`#/settings`, gear icon on every page):
  Deck AI configuration, Deck Finder creators, a tracker-status readout
  (monitoring/card DB/log DB/version), a single sun/moon theme toggle, and the
  Database Health link — all in the web UI. The old Qt dialog remains as a
  fallback.
- **Colorless is a color**: the colorless diamond ("C") now shows wherever
  colors do — Recent Games, the Decks table, deck and game pages, and the live
  scoreboard — for decks and opponents whose known cards are all colorless
  (Eldrazi, artifact decks), instead of showing nothing.
- **Sidebar & navigation**: a Live Log entry above Overview that turns green
  while the tracker runs and red when it's stopped, an icon on every nav item
  (icon-only when the rail is collapsed), a Deck Finder button with a magnifier,
  and a global search that finds cards or decks.
- **Deck colors everywhere**: color pips on the deck page header, a Colors
  column on the overview Decks table, and a Colors column in Recent Games
  (between Deck and Format). Colors are judged lands-first from real casting
  requirements — land identities carry double weight, hybrid pips ({U/B})
  never force a color, a single off-color card never counts, and decks
  tracked before decklist capture fall back to the cards they were seen
  playing, so every deck gets pips.
- **Card page overhaul**: sections reordered (Summary, Opening Hand Impact,
  opponent impact, Played By Side, Repeat Draws, Opponent Repeat Draws, Your
  Decks), an Avg Per Game metric, the same ambient card-art backdrop as the
  deck page, and a new **"Opponent Could Have Played It"** panel — games
  where the opponent's revealed colors could cast the card, how often they
  actually did, and the appearance rate. Computed live from existing data,
  no backfill.
- **Recent Games**: the Match Record column is gone from the top level (a
  win is a win) — expanding a Bo3 match shows "Match record: 2–1" in the
  flyout instead.
- **Deck page polish**: hero-sized signature art (with a by-name Scryfall
  fallback for new sets whose Arena-ID mapping hasn't landed yet), the Copy
  Arena Deck button moved into the topbar beside the card search, and
  Decklist Changes moved down between Vs Opponent Colors and Recent Games.
- **Overview**: the deck page's Land Statistics (Normal/Flood/Screw split
  across all classified games) now heads the land section, Opponent Meta
  pages at 10 rows instead of silently cutting at 15, and the Decks table
  dropped Life Gained / Game to stop horizontal scrolling.
- **Fit and finish**: Combat & Resources "(N drawn)" counts render as small
  muted one-line suffixes instead of wrapping, the card-search focus ring is
  a single clean accent border, pages scroll clear of the Back to top pill,
  official card-type symbols (chalice, claw mark, sunrise…) with singular
  labels in the deck-list type boxes, and "Imported Deck" games retitle
  themselves the moment the renamed deck's first game lands instead of
  waiting for a tracker restart.

## 0.5.7

Rolls up everything since 0.5.5 (including the 0.5.6 beta's date repair).

- **Mana columns everywhere cards are listed**: the deck page's Deck List &
  Sideboard, and the game page's Opening Hand, Drawn Cards, Cards Played, and
  Opponent Deck tables all show each card's cost with official symbols.
- **Opponent Deck on the game page** replaces "Opponent Revealed Cards", split
  into Opponent Played Cards (with the turn(s) each copy hit, like your own
  Cards Played table) and Opponent Revealed Cards (visible draws, discards,
  mills, exiles).
- **Table totals**: proper totals rows on the deck list and sideboard, and on
  the game page's Drawn Cards, Cards Played, and Opponent Deck tables.
- **Mana costs on the deck list**: a new Mana column (between Card and Type) shows
  each card's cost with the official MTG symbols — hybrid, twobrid, Phyrexian, X,
  the lot — rendered from a bundled icon font (mana-font), no network needed.
  Costs come from Arena's own local card database (backfilled into the tracker's
  `cards` table at startup and after each game, like color identities already
  were), with a browser-cached Scryfall lookup as fallback for anything Arena's
  DB doesn't cover. Works for every deck retroactively.
- **Deck list at a glance**: MTGA-style card-type count boxes (Planeswalkers →
  Lands) above the deck list, plus "N cards total" lines under the main deck and
  sideboard tables.
- **Mana-value stats in Combat & Resources** on both the game and deck pages:
  "Mana value / card played" and "Mana spent / turn" for you vs the opponent,
  computed from printed costs (lands excluded, X = 0) — a low cards-played count
  with high mana spent per turn reads very differently from four one-drops.
- **Repaired dates stored month/day-swapped by pre-0.5.5 versions** for day-first
  locales: games recorded before the locale-aware parser (e.g. 9 August read as
  8 September) landed months in the future and scrambled every date-sorted view.
  A one-time migration swaps them back using each tracker session's system-clock
  start time as the anchor — conservative by design, ambiguous rows are left
  untouched. Covers games, matches, turns, events, console logs, rank snapshots,
  and the payload archive. No database reset needed.

## 0.5.5

### Brawl

- **Brawl is now a first-class format**: commander win-rate tables on the Overview
  (your commanders and the ones you faced), an overall and per-queue record strip,
  Brawl queue labels plus commander matchup rows in Recent Games, and the commander
  tables page at 8 rows. The Competitive Brawl queue keeps its label even when
  Arena's deck attributes disagree, and Standard/Historic/ranked Brawl stay distinct
  everywhere.

### Per-game combat & resource stats

- **New tracked categories on the game page** — Removal (spot removal and board
  wipes played, with your drawn counts folded in, plus creatures/non-creatures lost
  to removal), Bounce (bounce cards played, permanents bounced to hand), Land
  Destruction (lands destroyed, successfully replaced by a land drop, lost for
  good, and the replacement rate), Counter Magic (counters played, and — from the
  actual stack outcome — how many landed vs failed), Tokens (created / destroyed /
  sacrificed / exiled per seat), and Poison counters. Card roles are classified
  from Arena rules text, so removal counts from the first game a card is drawn.
- **Historical games are backfilled automatically**: a one-time migration recomputes
  the behavioral stats (removed/bounced permanents, lands, countered spells) for
  every old game from its recorded timeline, and `scripts/backfill_card_role_stats.py`
  fills the classification-based columns using the local Arena card database.
  Stats that genuinely cannot be reconstructed (tokens, poison, opponents' draws)
  show a dash rather than a fake zero.
- Outcome reasons now detect **decked, poisoned, and timeout** endings that were
  previously labeled as concessions, and concede labels are short ("Opponent
  conceded" / "You conceded").

### Deck page

- **Combat & Resources on the deck page**: every game-page category as per-seat,
  per-game averages, in the identical column layout (the game and deck pages now
  share one deterministic arrangement instead of height-balanced masonry).
- New **Turn Timing** (average your/opponent turn time per game and per turn) and
  **Draw Quality** (average cards and lands seen/drawn, expected land rate)
  sections; **Formats** became win-rate rectangles per queue with BO1/BO3 labels;
  **Vs Opponent Colors** opens with Best Against / Worst Against highlight cards.
- The page picks up an ambient background tinted from the signature card's art,
  and metric cards across the deck and game pages gained icons.
- **Deck identity can no longer be misattributed**: the decklist actually submitted
  to a game now arbitrates which deck the game belongs to, fixing games recorded
  under a previously-played deck's name when the tracker launched mid-queue.

### Overview

- **Match-level records everywhere**: a Bo3 counts once — top row shows Matches /
  Wins / Losses / Win Rate / longest streaks with icons, Wins vs Losses splits are
  colored and Wins-first, and How Games End presents per-reason percentages in
  side-by-side Wins and Losses tables.
- **Constructed Ranked** section with lifetime match stats, a season dropdown,
  the rank chart, and per-season stats (constructed queues only — ranked Brawl
  tracks separately). New BO1-Ranked / BO3-Ranked quick filters, a searchable
  Deck filter, and the win-rate trend now covers the last 30 games.
- **Log timestamps are locale-safe**: day/month order is learned from unambiguous
  entries (with a system-locale fallback), fixing "today's games" sorting between
  older dates for day-first locales, and dates render in the viewer's locale.

### Game page

- Cards Played shows the turn(s) each card was played, Opponent Revealed Cards
  shows the reveal turn, Drawn Cards pages at 10 turns, and the Repeat Draws card
  view always shows the 3 and 4+ buckets — including the opponent's repeat draws.

### Fixes & maintenance

- **Fixed DB Health falsely reporting `GAME_EVENT_ASSIGNMENT_MISMATCH`** for post-game tail
  events (Bo3 sideboarding gaps, rank updates, summary lines) — on a real database every
  flagged row was a tail and none were misassigned. The old repair also *detached* those
  rows, deleting real timeline entries. The finding and repair now only act on events whose
  timestamp falls inside a different game's window, and the reassignment runs automatically
  at tracker startup (a new index takes the pass from 4.4s to ~150ms) so nobody needs
  `db_audit --repair` by hand.
- **Stopped tracking Welcome Deck Duels** (pre-made deck vs pre-made deck, e.g.
  "Welcome Deck Duels HOB"); migration v15 removes already-saved games of this mode and
  recomputes session stats. The README's "What isn't tracked" list and the dashboard's
  format filter are updated to match.
- **A new set's card database is picked up mid-session**: after each game the tracker allows
  one re-scan for a newer `Raw_CardDatabase`, so set-release day no longer needs a restart
  when Arena drops the new DB alongside the old one. Arena's card DB is now always opened
  strictly read-only, so the tracker can never create or modify files in Arena's folder.
- A concede during the opening mulligan decision is recorded as a real game instead of
  being skipped as a ghost.
- Database hygiene: new indexes on the game-events timeline and payload archive,
  `PRAGMA optimize` each launch, and `scripts/delete_untelemetered_games.py` (which now
  VACUUMs after deleting) to drop early games recorded without combat telemetry.

## 0.5.4

- **Proper Windows installer**: releases now ship `MTGA-Tracker-<version>-setup.exe`
  (Inno Setup) with a Start Menu entry, an Apps & Features uninstaller, and in-place
  upgrades. Installs per-user by default (no admin prompt) with an optional
  all-users/Program Files mode; uninstall asks before touching your tracked-game data.
  The portable `-windows.zip` is still published alongside it.
- **Multi-target spells show every target**: Arena sends one TargetSpec annotation per
  chosen target, and the tracker kept only the last one — Ram Through showed only the
  creature taking damage, not the attacker dealing it. Targets now merge in selection
  order. BlockerDeclared annotations got the same hardening (every affected id is
  treated as a blocker).
- The install-discovery log parser gained a second, Windows-verified marker (Arena's
  localization line names a file inside `Downloads\Raw` directly) and now normalizes
  Arena's mixed forward/back slashes.
- The "Resolved N previously unknown card label(s)" message no longer repeats on every
  launch: duplicate-name placeholder rows are folded into the real card's row once,
  and only actual changes are counted.
- Startup output tidied: Detailed Logs state prints only on changes, and one-time
  maintenance messages appear inside the startup banner instead of after it.

## 0.5.3

- **Arena installs are now found anywhere** — standalone (.msi) installs on any drive
  included. The tracker reads the install path Arena itself announces in the head of
  `Player.log` (the Unity `[Subsystems]` header, verified against a real log) and derives
  the card-database folder from it, ahead of the Steam-library and Program Files guesses.
- **Databases recorded without the card DB heal completely.** The startup backfill that
  rewrites `Card #N` placeholders now also covers mulligan-hand rows, labels with no
  matching `cards` row, and duplicate-name collisions — so a user whose install was
  previously unfindable gets their full history renamed on the first launch after updating.
  The DB Health finding for these labels now explains that restart-to-fix in plain language.
- Builds no longer use UPX compression, which was tripping antivirus heuristics on the
  unsigned Windows executables.
- Docs: `AGENTS.md` expanded and corrected as the single agent guide (no `CLAUDE.md`);
  added `docs/MTGA_INSTALL_DISCOVERY.md`.

## 0.5.2

- **Fixed the Deck Finder button on Windows** flashing a console that instantly closed
  ("...is not recognized as an internal or external command"): cmd.exe cannot parse the
  backslash-escaped quotes Popen produces for argument lists, so the spaced exe path was split
  apart. The launcher now builds a single cmd /S /C line using cmd's own quoting rules.
  Double-clicking the exe always worked; only the menu-bar/dashboard launch was affected.

## 0.5.1

- **Fixed "Local Card DB: not found" on Windows** (cards showing as `Card #NNNN`): the tracker
  now reads Steam's `libraryfolders.vdf` and checks every configured Steam library on every
  drive (root located via Program Files and the registry), plus Epic Games install paths — on
  Windows and macOS. When the DB still can't be found, the startup banner explains the
  consequence and the `MTGA_DATA_DIR` override.
- **Fixed the packaged Deck Finder starting with "No providers found"**: its provider modules
  load dynamically, so PyInstaller never bundled them. The build now collects every submodule
  and the registry has a frozen-build fallback list guarded by a drift test.
- Windows path display now uses `%USERPROFILE%` instead of `~`, so locations in the startup
  banner paste straight into Explorer or cmd.
- The AI deck guess no longer prints a stray console line after "Ready for next game..." — it
  lands silently in the game record and shows on Game Detail.

## 0.5.0

- Bundled the **Deck Finder** (MTGA Deck Downloader) as a companion tool: launch it from the
  menu bar or the dashboard sidebar, browse creator decklists (Moxfield, AetherHub, TCGplayer,
  magic.gg, MTGO, Untapped) in a sized terminal window, and copy lists in Arena import format.
  Its dependencies install with the tracker; creator lists live in `deckfinder_config.json` at
  the project top level.
- Added **AI opponent-deck identification**: with an OpenAI, Anthropic, or Gemini key, one
  small background call after each completed game names the opponent's archetype by its
  dominant colors and strategy. Shown as the Opponent Deck Type on Game Detail (color label as
  fallback); it never blocks live tracking.
  Reasoning-class OpenAI models are asked for low effort and retried once on token-starved
  empty replies; failures now surface a real error via `scripts/test_deck_ai.py`.
- Added a **Settings… dialog** to the menu bar app for the AI provider, key, and model, plus a
  Deck AI status line in the tracker startup banner.
- Moved `settings.json` to the project top level next to `config.py` (installed builds keep it
  in the app data folder; the old `data/settings.json` migrates automatically) and anchored the
  `.gitignore` `config.py` pattern so the Deck Finder's config module is tracked.
- Fixed finished games being overwritten by the next game's data when Arena re-sent a match's
  final GameOver state after the summary reset.

## Unreleased

### Dashboard performance

- The Overview loads less JavaScript up front and skips downloading and redrawing unchanged results on refresh.
- Review, All Games and deck reports open faster on long histories with missing decklists. Game Detail and the Live Feed look up card links from the events on screen.

### Fable optimizations branch

- Overhauled the light theme with a warm off-white palette: distinct panel/surface/raised
  elevations in both themes, per-theme tint tokens, light-mode timeline chip colors, deeper
  accessible accents, `prefers-color-scheme` support with live OS-follow, and an inline pre-paint
  script that removes the dark flash for light-theme users.
- Added a numbered schema migration runner: migration 2 backfills `cards.arena_id` from submitted
  decklists (exact card-image lookups), migration 3 backfills `game_card_summary.drawn_count` and
  adds drawn-only summary rows, migration 4 creates `game_annotations`.
- Unified the two divergent draw-quality implementations into `draw_quality.py` with
  decklist-exact land rates; the CLI and dashboard now agree, and the dashboard reports the land
  rate source per game.
- Surfaced `game_participant_stats` end to end: dashboard Combat section with per-deck aggression
  profiles and wins-vs-losses splits, deck Combat Profile cards, per-game seat comparison, and a
  corrected `damage_taken` (externally inflicted life loss instead of duplicating `life_lost`).
- Added decklist-aware deck analytics: per-card composition with seen-vs-expected draws and
  win-rate-when-seen vs not-seen (dead-weight report), decklist version history with diffs, and
  Bo3 game-1 vs post-board records with most-boarded cards.
- Added repeat-draw multiplicity analysis on the card page (copies seen per game vs hypergeometric
  expectation, win rate by multiplicity) and Land Availability on curve (N lands by turn N) on the
  dashboard and deck pages, plus a draws-by-turn strip on the game page.
- Added Habits & Schedule (weekday/time-of-day win rates, session fatigue), Streaks & Outcomes
  (run lengths, outcome reasons, kept-opener land counts), rank season selection with historical
  seasons, limited-rank capture, and a minimum-sample floor for Best Deck.
- Added Opponent Meta: a cards-that-beat-you leaderboard and deck-vs-archetype matchup records;
  wired the previously orphaned `deck_llm` module so opt-in LLM archetype identification fills
  `participants.deck_archetype` at game end.
- UI/UX pass: custom date-range filters everywhere (including `/api/card` and `/api/opponent`,
  which previously ignored all filters), URL-synced shareable filters, pagination and CSV export
  on every table, sort persistence, chart hover tooltips with accessible table fallbacks and
  colorblind-safe life lines, stale-data banners with retry on detail pages, visibility-paused
  polling, restored focus outlines, skip-to-content, and a consolidated collapsible Section used
  on every page.
- Added per-game Notes & Tags backed by the dashboard's first write endpoint
  (`POST /api/game/annotation`), a DB Health page at `#/audit` surfacing `db_audit` findings, a
  global search covering cards, decks, and opponents, and a `/` keyboard shortcut for search.
- Added a validated `dashboard.port` setting in `data/settings.json` and stopped tracking live DB
  WAL/SHM files and local backups.

- Added an adaptive macOS menu-bar template icon, transparent app artwork, canonical icon generation, a native `MTGA Tracker` Dock identity, and explicit packaged-app launch guidance.
- Saved the deferred full-card hover preview design in `docs/CARD_HOVER_PREVIEW_PLAN.md`.
- Prevented the macOS menu-bar controller from opening a second overlapping copy of its menu.
- Prevent repeated turn-one state messages from creating duplicate timing rows, and coalesce duplicate timing segments defensively during persistence.
- Made SQLite analytics resilient to concurrent dashboard reads with WAL, busy waits, and bounded
  write retries; exact missing turn durations now recover from durable console headers at startup
  and through the database audit repair.
- Prevent optional analytics failures from removing completed games and recover missing Recent Games rows from local event and console history.
- Prevent source and packaged desktop launchers from running simultaneously; the packaged app supplies the native MTGA Tracker identity while source launches retain Python runtime metadata.
- Added user-editable `settings.json` sizing for the desktop live-log window and increased its default size to 1400 by 1020.
- Enlarged the desktop live-log window, enabled its colored event output by default, and made menu-bar icon clicks open only the menu instead of relaunching the dashboard.
- Fixed live event rows using the previous game's analytics ID, added timestamp-based historical event reassignment, and made DB repair remove empty unknown-result game artifacts.

### Dashboard UI

- Ranked Best Deck by confidence-adjusted win rate instead of raw win rate alone, and exposed the
  selected deck's win rate, record, and game count on the overview metric.
- Sorted Formats alphabetically by default and defensively removed Midweek Magic/Momir rows and
  filter options from stale dashboard responses.
- Added exact submitted deck snapshots, deck-membership-aware Card Performance that excludes
  temporarily controlled opponent cards, and one-click MTG Arena deck export on Deck Detail.
- Modernized the sidebar wordmark to match dashboard heading typography, made the full brand link
  to Overview, and replaced low-resolution mana pips with crisp local vector symbols.
- Made the `MTGA Tracker` logo reliably return to the very top of Overview and standardized
  browser titles as `MTGA Tracker – <page>`.
- Enlarged Card Drill-Down imagery and persistently loaded the full card through the same
  Scryfall image path used by card hover previews.
- Added lazy full-card hover and keyboard-focus previews to every card link, plus linked yellow Timeline brackets and compact inline card-type chips.
- Removed the obsolete analytics eyebrow from every page header, realigned titles with the header controls, and standardized `Performance Overview` title casing.
- Removed redundant turn-start event rows from the Game Detail Timeline because each turn header already shows the turn boundary and active player.
- Added links from validated card references in Game Detail Timeline events to Card Detail, with return-to-Timeline navigation.
- Changed Game Detail flood indicators from red danger styling to the existing blue draw-quality styling.
- Added game detail routes with life charts, opening hand, drawn cards, played cards, and filterable event timeline.
- Added card drill-down routes with card art, by-deck performance, and opening-hand impact.
- Added filter-aware deck routes, sidebar scrollspy, deck/card table search, match recap rows, session recap rows, and empty-dashboard setup guidance.
- Extended the local dashboard API with `/api/game`, `/api/card`, filtered `/api/deck`, match/session snapshot data, and larger deck/card result limits.
- Added global tracked-card search with usage-ranked autocomplete results and direct card detail navigation.
- Expanded card analytics to include player and opponent usage, with compact side-by-side and deck tables.
- Added per-game draw totals, land-draw percentage, and Flood detection for games above 50% land draws.
- Expanded Flood detection to include total-land probability, consecutive land streaks, and six-land eight-draw windows, with the triggering evidence shown in Game Detail.
- Preserved dashboard section context when opening a game so Back returns to the originating table and scroll position.
- Merged Draw Quality into Recent Games and moved Recent Games directly below Win Rate Trend in dashboard navigation.
- Reordered dashboard content so its top-to-bottom section sequence exactly matches sidebar navigation.
- Consolidated Play / Draw and Momentum into Overview and replaced intersection-based navigation highlighting with position-based scroll tracking.
- Added game length and average turn pace to Recent Games and deck history, plus sortable per-turn timing with player/opponent totals and live/estimated provenance in Game Detail.
- Moved individual turn durations from the Game Detail timing table into Timeline turn headers while retaining the timing summary metrics.
- Added top-right collapse controls to every Game Detail section.
- Added every identified opponent card to Game Detail with played, revealed-draw, discarded, milled, and exiled counts.
- Added linked opponent names to Game Detail with a sortable head-to-head game history for each Arena player.
- Clarified card drill-down analytics with your record and loss rate when the opponent actually played the card, excluding revealed-only appearances.
- Added current-season constructed rank tracking and a Bronze-to-Mythic progress chart shared by ranked Standard Best-of-1 and Best-of-3, including existing-log backfill.

### Desktop Launcher

- Added a unified tracker/dashboard launcher with automatic browser opening and free-port fallback.
- Added a macOS menu-bar controller with tracker status, start/stop controls, dashboard access, a bounded live tracker log, and clean coordinated shutdown.
- Added PyInstaller app-bundle and DMG build scripts with bundled frontend assets and per-user Application Support storage.
- Added original card-analytics app and menu-bar icons, corrected the native application display name, and made the Live Tracker Log window open automatically with the dashboard.
- Added matching ICO, PNG, and Apple touch favicons to the web dashboard.
- Fixed custom database selection so the tracker and dashboard always read and write the same SQLite file.

## v0.4.0 - Complete Game Tracking & Auto-Summary (2025-11-19)

### Major Features

**Starting Hand & Mulligan Tracking**
- ✅ Shows your opening hand with card names
- ✅ Detects mulligans automatically
- ✅ Counts number of mulligans
- ✅ Tracks hand size (7, 6, 5, etc.)
- ✅ Displayed at start and in game summary

**Combat Tracking**
- ⚔️ Attacker declarations with power/toughness
- 🛡️ Blocker declarations showing what blocks what
- 💢 Combat damage tracking
- 💥 Creature deaths in combat
- Shows which player's creatures

**Spell Targeting**
- ✅ Shows what card/permanent was targeted
- ✅ Shows ownership of target (your vs opponent's)
- ✅ Example: "Lightning Bolt targeting Tarmogoyf (opponent's)"
- Works with removal, auras, counters, etc.

**Game Timer**
- ⏱️  Tracks game duration from start to end
- Shows minutes and seconds
- Displayed in final summary

**Auto Game Detection**
- ✅ Detects game start automatically
- ✅ Detects game end automatically
- ✅ Shows summary when game ends (no manual stop needed)
- ✅ Resets state for next game
- ✅ Tracker runs continuously through multiple games

**Improved Life Tracking**
- ✅ Fixed: Now accurately tracks between turns
- ✅ Only announces actual changes (not initial values)
- ✅ Only shows changes after turn 1
- ✅ Shows current life after change

**Enhanced Game Summary**
- 🏁 Automatic at game end
- ⏱️  Game duration
- 🎴 Starting hand displayed
- 🎉/💀 Win/loss detection
- 📊 All cards played by both players
- Shows card counts

### Game Flow Example

```
🎮 GAME STARTED

🎴 Your Starting Hand (6 cards):
   (After 1 mulligan)
   • Lightning Bolt
   • Mountain x2
   • Goblin Guide
   ...

⚔️  Turn 1 - YOUR TURN

🎯 You cast Lightning Bolt targeting Tarmogoyf (opponent's)
💥 Tarmogoyf (opponent's) was destroyed

⚔️ You attacking with Goblin Guide (2/2)
🛡️ Opponent blocking with Wall (0/4)

🏁 GAME ENDED
⏱️  Game Duration: 8m 42s
🎉 You won!
```

### Files Added
- `docs/COMPLETE_GAME_TRACKING.md` - Complete feature documentation

### Files Modified
- `src/mtga_tracker/tracker.py` - Major expansion of tracking features
- All new tracking systems implemented

### Breaking Changes
None - fully backwards compatible

## v0.3.0 - Instant Detection & Interaction Tracking (2025-11-19)

### Major Improvements

**Instant Detection Fixed**
- ✅ Instants are now properly tracked
- ✅ Added support for "PlaySpell" category (in addition to "CastSpell")
- ✅ All spell types now detected reliably

**Interaction Tracking**
- ✅ Destruction effects show ownership: "Serra Angel (your) was destroyed"
- ✅ Multiple removal types tracked:
  - 💥 Destroy
  - 🚫 Exile
  - ⚰️ Sacrifice
  - 🗑️ Discard
  - 🚫 Counter
- ✅ Shows which player's card was affected

**Additional Game Events**
- ✅ Card draw tracking: `📥 You drew a card`
- ✅ Scry tracking: `🔮 You scried`
- ✅ Mill tracking: `🌊 You milled Brainstorm`
- ✅ Sacrifice tracking with ownership

**Debug Tools**
- ✅ debug_annotations.py - Analyzes all annotation categories in log
- ✅ Shows instant/sorcery detection
- ✅ Shows destruction/removal patterns
- ✅ Recommends which categories to track

### Files Added
- `debug_annotations.py` - Comprehensive annotation analyzer
- `docs/INTERACTION_EXAMPLES.md` - Examples of all tracked interactions

### Files Modified
- `src/mtga_tracker/tracker.py` - Expanded annotation processing
- `docs/EXAMPLE_OUTPUT.md` - Updated with new features

### Examples

**Before:**
```
🎯 You cast Lightning Bolt (Instant)
💥 Vampire Nighthawk was destroyed
```

**After:**
```
🎯 You cast Lightning Bolt (Instant)
💥 Vampire Nighthawk (opponent's) was destroyed
   Opponent lost 3 life (17)
```

**Now also tracks:**
```
👤 Opponent cast Thoughtseize (Sorcery)
🗑️ Force of Will (your) was discarded

🎯 You cast Opt (Instant)
🔮 You scried
📥 You drew a card
```

## v0.2.1 - Player Detection & Life Tracking Fixes (2025-11-19)

### Bug Fixes

**Player vs Opponent Detection**
- 🐛 Fixed: Player/opponent showing backwards
- ✅ Auto-detects player seat ID from log
- ✅ Scans matchGameRoomStateChangedEvent for seat assignments
- ✅ Shows detected seat on startup

**Life Total Tracking**
- 🐛 Fixed: Life totals not updating correctly
- ✅ Uses detected seat IDs for life mapping
- ✅ Prevents false announcements at game start
- ✅ Only announces changes after match begins

### Files Added
- `debug_seats.py` - Seat ID detection analyzer
- `docs/TROUBLESHOOTING.md` - Common issues and solutions

## v0.2.0 - Narrative Output & Card Name Resolution (2025-11-19)

### Major Improvements

**Card Name Resolution**
- ✅ Actual card names instead of IDs using Scryfall API
- ✅ Local caching to minimize API calls (stored in `data/card_cache.json`)
- ✅ Automatic card lookup on first encounter

**Game State Tracking**
- ✅ Life total tracking with change notifications
- ✅ Turn number and active player display
- ✅ Match start/end detection
- ✅ Clear turn boundaries with life totals

**Better Output**
- ✅ Narrative-style output that tells the story of the game
- ✅ Visual icons for quick identification (🎯 You, 👤 Opponent, 💥 Destroyed)
- ✅ Card type information (Creature 2/3, Instant, etc.)
- ✅ Event deduplication (no more duplicate announcements)
- ✅ Improved summary with card counts

**Code Architecture**
- ✅ New `CardDatabase` class for card name lookups
- ✅ `GameState` class to track match state
- ✅ Cleaner event processing with proper filtering
- ✅ Removed duplicate/noisy output

### Files Added
- `src/mtga_tracker/card_database.py` - Card name resolution
- `docs/EXAMPLE_OUTPUT.md` - Example of improved output
- `CHANGELOG.md` - This file

### Files Modified
- `src/mtga_tracker/tracker.py` - Complete rewrite of event handling
- `src/mtga_tracker/log_parser.py` - Improved JSON parsing (by user)

### Breaking Changes
None - backwards compatible

## v0.1.0 - Initial Release (2025-11-19)

### Features
- Basic log file monitoring
- Cross-platform support (macOS, Windows)
- Card ID tracking
- Console output
- Player vs opponent tracking
