<p align="center">
  <a href="https://tappstracker.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.svg">
      <img src="docs/images/hero-light.svg" alt="Tapps Tracker: Free MTGA Tracker. Track every game, entirely on your machine" width="760">
    </picture>
  </a>
</p>

<h3 align="center"><a href="https://tappstracker.com">tappstracker.com</a></h3>

<p align="center">
  Downloads for macOS and Windows, the full feature tour, and the changelog —
  free, open source, no account, no cloud.
</p>

<p align="center">
  <a href="https://github.com/pattont/MTGA-Tapps/releases"><img src="https://img.shields.io/badge/download-latest%20release-2ea44f" alt="Download the latest release"></a>
  <img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows-lightgrey" alt="Platforms">
  <img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License: AGPL-3.0">
  <a href="https://discord.gg/ExfW3HaZgb"><img src="https://img.shields.io/badge/discord-join%20the%20community-5865F2" alt="Join the Discord"></a>
</p>

# Tapps Tracker

Tapps Tracker follows your MTG Arena games on macOS and Windows. Mark a play
as it happens, review the match afterward and export a clip of the turn that
decided it. Your history stays in a local database. No account is required.

[Quick start](QUICKSTART.md) · [Screenshots](#screenshots) · [Replay and clips](#replay-beta) · [Personal Meta](#personal-meta) · [AI Coach](#ai-coach-optional) · [Changelog](CHANGELOG.md)

> **Feedback** is the speech bubble to the left of Stream Kit. You can also choose **Send feedback**
> from the desktop menu. [Report a bug on GitHub](https://github.com/pattont/MTGA-Tapps/issues/new)
> or [email questions, ideas and private feedback](mailto:admin@tappsai.dev?subject=%5BTapps%20Tracker%5D%20Feedback).
> GitHub issues are public. The dashboard fills in the tracker version, operating system
> and page when available. It never attaches logs or game data.
>
> Join the community on [Discord](https://discord.gg/ExfW3HaZgb). If Tapps Tracker helps
> you, [star it on GitHub](https://github.com/pattont/MTGA-Tapps) so other players can find it.

![Overview with win rate, play and draw records, recent results and the rolling win rate chart](docs/images/overview.png)

## What it does

**Try this in your next game.** Choose **Bookmark now** on the Live Scoreboard
when you have a close decision. With the overlay visible, press **Option+Shift+B**
on Mac or **Alt+Shift+B** on Windows. After the match, [save a reason or note](#review-your-wins-and-losses),
then open the gold pin in [Replay](#replay-beta). Choose **Clip this turn** to
save the play as an MP4.

**Live tracking.** One lightweight app — menu bar on macOS, system tray on
Windows — runs everything: it follows your game in real time (casts, draws,
lands, combat, life totals, stack resolution), writes tracked games to the local
analytics database, and serves the dashboard. The **Live Scoreboard** page
sits right in the dashboard: both players' life, colors, and deck, your record
with this deck and against this opponent (and, in Brawl, against their
commander), the turn clock, today's record and games, and a play-by-play
feed that reads exactly like the per-game timeline — no separate window to
manage. Between games the previous game's final scoreboard stays up until the
next match starts.

**In-game overlay.** A slim rail docked beside Arena with the turn, the odds
your next draw is a land, and cards left in your library — opening into a
panel with your whole decklist and the chance of drawing each card next. On
from the first launch, in every game mode, and it reads only the tracker.

**Stream Kit.** Twelve transparent OBS and Streamlabs widgets for streamers: the
whole in-game overlay, a TV-style scorebug, your deck's odds and record, what the
opponent is on, a flood/screw meter, a Victory/Defeat card after each game, an
intermission card and more. See [Stream Kit](#stream-kit-obs-widgets).

**Deck analytics.** Every deck gets a drill-down page tinted with its signature
card's art: per-game combat and resource averages for both players, turn-pace
and draw-quality summaries, card performance, mulligan results, decklist
version history with diffs, land statistics with flood/screw classification,
win & loss streaks, per-queue records (BO1/BO3, ranked/unranked, competitive
Brawl), Bo3 sideboarding records, and Best Against / Worst Against opponent
color highlights.

**Game forensics.** Each game page reconstructs the match: opening hand and
every mulligan (including the card you bottomed) for you — and how many times
your opponent mulliganed, which Arena reports for both seats — drawn cards
with the turn they arrived, draw-quality analysis with statistically-grounded
flood/screw detection (expected lands come from your actual decklist, not a
generic ratio; a run of lands is only flagged when it was unlikely for the game's
length, and is not flood unless the land count was high too), a life-total chart, per-seat combat summaries, and the
complete event timeline. Scry totals for both seats show how many cards were
kept on top or bottomed, with the choices recorded in the timeline.

**Share a game.** Turn any game into a social post, replay clip or PDF
report from the **Share** button on its page, with the opponent's name hidden
unless you choose otherwise. See [Share a game](#share-a-game).

**Share a deck.** Share a deck’s record with a picture of the deck
or open its Deck Report from the **Share** button on the deck page. See
[Share a deck](#share-a-deck).

**Replay (beta).** Watch a completed game on a 3D table with card art, both
players' zones, the stack, life totals, an action log and turn controls.
New games tracked with replay capture show **Recorded** detail; older saved
games can play as **Reconstructed** replays with approximate board details.
Export a video locally from the browser. Replay links appear beside games in
the Live Scoreboard, Recent Games, All Games, deck and opponent histories,
and Game Detail; its sidebar page lists recent replays. See [Replay](#replay-beta)
below.

**Interaction analytics.** Every game records what both players did with their
interaction: removal and board wipes played (and how many you drew), creatures
lost to removal, counter magic — including how many counters actually landed
versus fizzled — bounce, land destruction with replacement rates, token
lifecycles, and poison. Cards are classified from their Arena rules text, and
a one-time backfill computes these stats for the games you tracked before the
feature existed.

**Opponent intelligence.** Revealed cards identify the opponent's colors, named
with community archetype names (Dimir, Jeskai, Mono-Red…), tracked across your
history so you can see which matchups actually beat you. With no key and no
account, the opponent's deck gets a name from the current meta decks — "Mono-Green
Landfall" instead of "Mono-Green". The Overview's **Matchups** section, right
after Decks, shows your record against each opponent deck with each of your decks,
the same by opponent color combination, and your most-faced opponents; each
opponent deck has its own page with your record on the play and on the draw, the
cards it played against you and your latest games against it. Each deck page has a **Matchups**
list for that deck. A name the tracker got wrong can be changed for one match, or
renamed everywhere; see [Opponent deck names](#opponent-deck-names-and-matchups).
The **All Opponents** page lists everyone you've ever been paired against (a Bo3
counts once) with a per-opponent page behind each name.
Optionally, bring your own AI key (OpenAI, Anthropic, Google, or xAI), or run a
model on your own computer with Ollama or LM Studio, and the tracker names the
opponent's archetype — "Jeskai Control", "Gruul Aggro" — after
each game.

**Brawl, done properly.** Commanders are tracked from the command zone of
every Brawl game — yours and your opponent's. The Brawl section on the
Overview shows your overall record, your record in each queue (Brawl, Brawl (Ranked),
Standard Brawl), **Best commander** and **Worst opponent
commander** cards with card art, and **Your Commanders** / **Faced
Commanders** win-rate tables, because Brawl players think in commanders, not
deck names. Game pages open with a commander-vs-commander strip; deck pages
use the commander as the deck's signature art, keep it in the decklist and
Arena export, and list the opponent commanders you've faced with your record
against each. Recent Games rows expand to show the matchup with colors, and
the Live Scoreboard shows your lifetime record against the commander across
the table. Starting life and command-zone recasts are handled; Brawl is
recognized from Arena's match format, never from deck size.

**Deck Finder.** Browse current decklists from seven sites and creators,
including keyless YouTube descriptions, in a site-colored dashboard view.
Inspect the full deck beside the results, open its source, copy Arena import
text, save it to a Deck Manager collection, or use **Add to Arena** where the
native deck integration is supported.

**Deck Manager (beta).** Keep decks beyond Arena's active-deck limit in a
local library separate from your played-deck statistics. Organize them with
named collections, revisions, notes, search and recoverable Trash. Save
from Deck Finder, import a decklist, or capture lists
available in Arena's log. Copy a saved list into Arena on either platform.
The guarded native integration can also back up, move and restore decks
directly on supported Apple Silicon Macs and 64-bit Windows PCs. See [Deck Manager](#deck-manager-beta)
below.

**Buy on Paper.** From Deck Finder, Deck Manager or a deck page, see what a deck
costs in paper card by card, untick what you already own, and compare totals at
TCGplayer, Card Kingdom and Mana Pool from each store's own prices. Then open the
rest in that store with one click. See [Buy on Paper](#buy-on-paper) below.

**Backup & restore.** Everything the tracker knows — games, settings, Deck
Finder creators, saved deck library, overlay preferences — in one `.tappsbackup` file, written
into any folder you choose. Point it at a folder your cloud client syncs and
your history follows you to another computer; **Merge** brings two
computers' games together.

**Startup and updates.** Start with Windows or macOS, quietly in the tray or
menu bar, so tracking is ready before you queue. New versions of the installed
app download in the background, are checked against a signed manifest, and
install when you click **Restart to update**: never mid-game, and only after a
backup of your history. Both live in [Settings](#settings).

**The long game.** Match-level records (a Bo3 counts once, like the ladder
does), win-rate trends, How Games End with per-reason percentages — concedes,
damage, decking, poison, timeouts — Constructed Ranked lifetime and per-season
stats beside the rank chart, win rates by weekday, time of day and games into
the day, every day you played with its record, format
breakdowns, and a database health audit that can repair its own
inconsistencies. Historical backfills recover stats where the recorded
events contain enough evidence; unavailable values remain blank.

### Explore your history

- If the tracker or computer stops during a game, the next tracker launch
  checks for unfinished games. It backs up the database before removing
  partial events, turns and live bookmarks. Completed games stay in your
  history, including earlier games in the same Best-of-3. An interruption
  counts as neither a win nor a loss. **Settings → Database health** also
  reports interrupted games. If the backup fails, the tracker leaves the
  data in place and tries again at the next launch. It keeps the two latest
  automatic recovery copies beside the database as `*.backup.*.interrupted`.
- In **All Games → Advanced search**, combine a deck, opponent or commander
  name with outcome, play or draw, draw status, mulligans and a range of
  total turns. Both bounds count. Apply and bookmark the address to use
  the search again. The address includes any name you typed. Games Report
  follows the search, including when you change the report period. Edit
  still selects whole Best-of-3 matches.
- On a deck page, **Mulligans** shows the three cards you most often put
  on the bottom after keeping a hand. Each copy counts once. **Show all**
  lists the rest. The count under the heading tells you how many games
  have recorded choices. Throwing back a whole hand adds nothing to the list.
- Open **Decklist Changes** in the deck sidebar to see each version’s record.
  By default, the table shows card changes and the difference in win rate
  from the previous version. Use **Compare Versions** in the header to compare
  every row with a version you choose.
- On a deck page, **Land Statistics → Land Availability** shows your
  recorded games and lets you compare land counts. The history counts
  both players’ turns, as Arena does. For the odds, pick a target on
  your own turn 2, 3, 4 or 5. The highlighted row uses your latest
  registered main deck in view. The other rows show how adding or cutting
  lands changes the odds in percentage points at the same deck size.
  Choose **Custom sources** for a specific color or another target.
  The model assumes a random seven and regular draw steps. It ignores
  mulligans, hand smoothing, extra draws and whether a source enters tapped.
- **Win Rate Trend** has its own range picker. The dashed line shows games
  before that range. Each point includes up to 30 decided games. Low and
  high use full 30-game windows ending inside the selected range. Hover or
  use the arrow keys to see the record behind each point.
- In **Constructed Ranked**, pick a season to see your climb and peak.
  The chart zooms to the divisions you visited. Choose **Full ladder** for
  the whole scale, or switch to Mythic percentiles or places when available.
  Overview filters narrow the records and streaks. The ladder still covers
  the full season. Expand the total below it for streaks across seasons.

## Settings

Open **Settings** from the gear at the top right of the dashboard or from the
menu-bar / tray icon. Type a name or keyword such as `YouTube`, `backup` or
`dark mode` in **Search settings**. Click a match or use the arrow keys and
Enter to jump to it. The section opens and the setting is highlighted.

A **Tracker** card at the top shows your game count, version and file locations.
The other settings are grouped below it.

- **General**: **Startup** (start with Windows or macOS, and whether to open the
  dashboard) and **Updates** (automatic checks, downloads and installs, plus
  **Check now**).
- **Features**: on/off switches for the [in-game overlay](#in-game-overlay),
  [post-game review](#review-your-wins-and-losses), [Buy on Paper](#buy-on-paper) and [Deck naming](#opponent-deck-names-and-matchups),
  and the creators [Deck Finder](#deck-finder) follows.
- **AI**: one switch for every AI feature, the AI provider (key, model and
  prices), and a switch for [Deck AI](#ai-deck-identification-optional) and each
  [AI Coach](#ai-coach-optional) feature.
- **Streaming**: a link to the [Stream Kit](#stream-kit-obs-widgets) page, which has
  its own icon at the top right.
- **Your data**: [backup & restore](#backup--restore) and
  [collection export](#export-your-collection).

Running Tapps Tracker again while it's already open does nothing, so you never
get two copies tracking at once.

![Settings with tracker status, startup, appearance, updates and saved game modes](docs/images/general-settings.png)

## In-game overlay

A small always-on-top window docked beside Arena, on from the first launch.
Turn it off (or back on) from **Settings → In-game overlay** or the
menu-bar icon.

With the overlay running, choose **Preview overlay** in **Settings → In-game overlay**
to try the panels and styles with sample cards, even without Arena. You can drag
the overlay and customize it. The preview ends when a game starts, you leave
Settings or you choose **Stop preview**. Sample cards stay out of your history.

### The rail

<table>
<tr>
<td><img src="docs/images/overlay-rail.png" alt="Deck rail with turn, land odds, cards left and the bookmark button" width="58" height="305"></td>
<td>
What it shows at rest: the <b>turn</b>, the chance that your next <b>draw is a land</b>, and how much of your <b>deck</b> is left (the bar goes yellow once half the deck is gone, red under 15 cards).
<br><br>
The arrow opens the panel. Under ⚙ → <b>Customize rails</b>, choose which stats appear on each side and drag them into order.
</td>
</tr>
</table>

### The bar

<img src="docs/images/overlay-bar.png" alt="Bar with both deck controls, turn five, land odds and a bookmark button" width="590">

**Settings → In-game overlay → Minimized appearance** swaps the rails for one small bar.
It starts in the bottom-left corner. Drag the logo and release it to snap the bar
to the nearer top or bottom edge. It keeps your horizontal position wherever it fits.
Its **Deck** and **Opponent** buttons show
and hide the two panels, and the Opponent button carries their colours and deck
name during a game. Turn and land odds follow the buttons by default.
Open **Customize** from the gear to reorder items or drag them onto **Hidden**.
You can also show your library count, today's record, flood or screw status,
opponent lands played and rank.

**Minimal** uses the same controls and order with white icons and numbers
on a dark strip.

<img src="docs/images/overlay-minimal.png" alt="Minimal overlay with turn, land odds and the live bookmark button" width="498">

### The panel

<img src="docs/images/overlay-panel.png" alt="Deck panel with copies remaining, draw odds, flood meter and today’s record" width="301">

Your full decklist with copies left and the chance of drawing each card
next, land-drop odds for the next one, two and three draws, and a Play/Draw
pill. Sort by odds, mana value or name. Hover a row and the card appears
beside the panel with its next-draw, within-2 and within-3 odds. Lands fold
into one row, the sideboard is a row, and in Brawl the cards already drawn
collapse into a **Drawn** group. When the game ends the final library stays
up, marked **FINAL**, until you leave the results screen.

When you open sideboarding in a constructed Best-of-3, a separate window
on the overlay display shows your [saved plan](#sideboard-guide) for this matchup.
It lists the swaps, your note, the game results and who chooses play or draw.
Without a plan it shows what you swapped in the last matching series. If the
opponent deck is still unidentified or there’s nothing to show, no window opens.

Drag the title bar to move it or click **−** to minimize it. It disappears
when you submit your deck, leave the match or start the next game. You can
turn it off in **⚙ → Sideboard popup (Bo3)**. You can keep typing in the
post-game review while you sideboard and when the next game starts.

<img src="docs/images/overlay-sideboard.png" alt="Saved sideboard plan for game two with cards coming in and going out" width="370">

The foot of the panel shows today's record (every game since midnight):
wins–losses, win rate, and your win rate on the play and on the draw. It stays
up between games. Pick **One line** (the default), **Full** (the Stream Kit
Record widget: your rank in ranked games, your record with this deck today, and
Play and Draw columns) or **Off** under **Today's record** in the ⚙ menu.

For a plainer list, pick **Deck list → Deck tracker** in the ⚙ menu: copies left,
name, cost and next-draw odds for each card, as the Stream Kit's deck tracker
shows them, without the sideboard, flood meter or today's record.

### The opponent panel

<img src="docs/images/opponent-overlay-panel.png" alt="Opponent panel showing Rakdos Midrange, library and graveyard counts, and cards played" width="301">

A second panel sits on the other edge of the screen, up only during games.
**Settings → In-game overlay → Which panels do you want?** picks what the overlay shows: **Both**
panels (the default), **My deck** alone, or **Opponent** alone, for players who
find their own deck list too busy. Open, it shows the opponent's deck (their
commander in Brawl, a guess from your own past games when Deck AI has named
decks with the same cards, otherwise their colours), your record against that
deck, lands played, library count, hand size, graveyard size and total mana
value in the graveyard. Cards are sorted and colored by type, with the mana
cost under each name and the play count on the right. Lands fold into one row.
A new play lights up briefly. Hover for the card image.

The opponent rail starts with their colors, library count, lands played,
hand size and graveyard count. It has its own pin and its own hotkey (`Alt+Shift+O` / `⌥⇧O`).
The deck name is an estimate. In Best-of-3, select **Game 1** or **Game 2**
to review an earlier game in the same match. **Revealed only** lists cards
you saw but your opponent never played that game. Select **Current** to
return to live plays. Turn this off with **Previous opponent games (Bo3)**
in the overlay gear menu. Stream Kit’s **What they’re on** has its own
**Previous games (Bo3)** switch. Right-click its browser source in OBS and
choose **Interact** to select the game viewers see. Both views show tabs only
when an earlier game has cards to review. Under **Graveyard**, mana value is
the sum of the mana values of all cards currently in that graveyard.

Pin the panel to keep it out, or leave it unpinned and the rail unfolds it on
hover and folds it back a few seconds after the cursor leaves. Scale,
opacity, dock side, max height, hotkeys (`Alt+Shift+T` / `⌥⇧T` toggles,
`Alt+Shift+H` / `⌥⇧H` hides) and a **Restore defaults** button live in its ⚙
menu. It appears only while Arena is running, on Arena's screen, and works
in every game — including the practice and event modes the tracker doesn't
save.

**Bookmark a play** with the bookmark icon or `Alt+Shift+B` (`⌥⇧B` on Mac)
while the overlay is visible during a tracked game. The confirmation offers
**Undo** for two seconds. The **Live Scoreboard** also has **Bookmark now** and
lets you remove individual marks during play or while the last game is on screen.

The overlay reads the local `GET /api/overlay` and sends bookmark actions
to the tracker on this computer. Card images come from Scryfall. The overlay
never reads Arena's memory or screen. The macOS shell supports Arena's
fullscreen Space. On Windows, use windowed or borderless mode if exclusive
fullscreen covers the overlay. It is a separate ~5 MB
native app (Tauri) shipped inside the tracker.

## Stream Kit (OBS widgets)

Twelve transparent widgets for OBS and Streamlabs:

- **Full overlay**: the in-game overlay as one source, with its sideboard beside or
  below it and a background slider.
- **Deck tracker**: copies left and next-draw odds for each card.
- **Scorebug**: a TV-style bar with both players, life totals that flash when they
  change, the turn and whose it is, and the match score in Bo3.
- **Record**: today's wins, losses and win rate, on the play and on the draw, rank,
  and your record with this deck today.
- **Recent games**: today's games under today's record (the last 1 to 25).
- **Deck stats**: the current deck's win rate and record, with ranked and casual,
  play and draw, and recent form, each optional.
- **Matchup**: opponent, colors, likely deck, head-to-head, play or draw, Bo3 game.
- **What they're on**: the opponent's likely deck and every card they've played
  this game, grouped by type.
- **Flood / screw meter**: lands seen against what the deck should give you, with
  Game Detail's verdict and the chance the next draw is a land.
- **Game result**: a Victory or Defeat card for a few seconds after each game.
- **Card spotlight**: a large image of each card as it's cast.
- **Intermission**: your own title over today's record and results, the deck and
  the rank climb since midnight, for a "be right back" scene.

A card list too long for its source (a 100-card Brawl deck) scrolls itself slowly.

To record reasons and notes while streaming, use the desktop app’s **Post-game review**
window. It opens by default after recorded wins and losses and has separate tabs
for Best-of-3 games. The **Game result** widget never shows these entries.
Capture only the Arena window in OBS and check the preview with the review open.
Capturing the whole display can show the popup and anything you type.

On the **Stream Kit** page (the broadcast icon at the top right, next to Settings),
pick the options, copy a widget's link and paste it
into a **Browser** source at the size shown; **Preview** shows it with sample data.
Each widget has a **Show** list, so with several on screen you can turn off a
number another one already shows.
Widgets appear only when there's something to show, and nothing runs until one is
open. They work on the computer that runs the tracker (not yet from a second
streaming PC). Thanks to MrNaosu for the idea.

![The Stream Kit page: the widgets with their options and links](docs/images/stream-kit.png)

## Screenshots

**Live Scoreboard** keeps both life totals, the turn clock and the opponent’s
cards beside the live feed. Choose **Bookmark now** to save the latest action.

![Live Scoreboard during a game with the bookmark control beside the live feed](docs/images/live-log.png)

**Recent Games** shows the result, decks, format and pace of each game. Expand
a Best-of-3 to see the individual results. **All Games** keeps the selected format and queue.

![Recent games with format filters, results and replay links](docs/images/recent-games.png)

**Constructed Ranked** shows your season record and highlights promotions
on a stepped ladder chart. Expand the record below it to compare seasons.

![Season statistics and the path through the ranked ladder](docs/images/ranked-games.png)

**Habits & Schedule** shows when you play and how your results change over a
session. Pick a time slot to see the games behind its record.

![Weekday records, play schedule and win rate as a session progresses](docs/images/habits.png)

**Formats** answers two different questions. Which queue did you play most
often, and which took the most time? Switch between **Games** and **Time played**.

![Games, win rate and time played by format and queue](docs/images/formats.png)

**Your decks** shows artwork, play style, win rate and combat statistics for
each deck you have played, even if you later removed it from Arena. Search by
name, sort by a column or change **Min. games** to focus on larger samples.

![Decks table on the Overview](docs/images/deck-overview.png)

**All Decks** shows wins and losses beside each win rate. Filter by color,
format or date. On smaller screens, expand a deck to see its playstyle and
combat statistics.

![All Decks with playstyles, colors, records and win rates](docs/images/all-decks.png)

**All Games** lists your games newest first. Expand a Best-of-3 match to open
an individual game or its replay. Choose **Edit** to select games for a report.

![All Games with format filters, match results and replay links](docs/images/all-games.png)

**Deck Detail** shows how your win rate has changed. Check the mana curve,
compare matchups or open a sideboard guide for the deck.

![Deck Detail with the deck’s colors, win rate trend and mana curve](docs/images/deck-detail.png)

**Game Detail** compares both players’ turn timing, combat and resources.
Open **Life Totals** to replay the turn with the biggest drop in life.

![Game Detail with the result, matchup, turn timing and combat stats](docs/images/game-detail.png)

**Opening hand and Your Deck** — every hand you saw before keeping, the kept hand as
cards, and the deck you played as stacks by card type with the sideboard below:

![The seven cards kept and the deck grouped by card type](docs/images/game-detail-hand.png)

In games 2 and 3 of a Best-of-3, the cards you boarded in and out sit above the deck:

![Your Deck in game 2 of a Best-of-3, with the sideboard changes from game 1 above it](docs/images/game-your-deck-bo3sideboard.png)

**All Opponents** — everyone you've been paired against, searchable, each
name opening a page with your full history against them:

![All Opponents page](docs/images/opponents.png)

**Challenges** — your Direct Challenge games against friends: your record
against each one, bragging rights (favorite victim, nemesis, best and worst
deck, fastest win, longest game), how each deck has done and every game, with
replays (sample friends):

![Challenges page](docs/images/challenges.png)

## Replay (beta)

Replay is built into the game pages, so you do not have to hunt for a recording.
Open **Replay** in the sidebar to browse recent games, use **Watch replay** on
the Live Scoreboard after a match, or use the play icon in Today's Games,
Recent Games, All Games, and deck or opponent histories. Game Detail has a
**Watch replay** button and links in its event timeline that jump to that
moment in the replay.

![Replay list with game results and Recorded badges](docs/images/replay-list.png)

Hover over the timeline to preview a turn, time and action. Click to jump
there, or drag the playhead. Search **Actions** for a card name or a step
such as combat. **Enter** pauses at the next match, **Shift+Enter** goes
back one match and **Esc** clears the search.

Use **Next combat** in Actions or press **C** to pause at the next attack.
The shortcut works with Actions collapsed. If an older game only recorded
a block or combat damage, Replay jumps to that event.

Blue sparkles above the timeline mark turns from your latest saved **AI
Coach** review. Hover or focus a marker for a preview of the advice. Click
it to pause at the start of that turn. Replay Options can hide these markers.
Opening a replay never starts an AI request.

Step through actions, inspect cards on the table, and choose table and
sleeve colors in Replay Options. **Textured** gives the felt a finer grain and
**Smooth** removes the grain. Both use sharper sleeves, tighter shadows and
a thin wood border by default. Under **Border**, choose **Wood**, **Black**,
**Carbon fiber** or **None**. None extends the felt to the edges of the table.
**Restore original colors** restores your previous felt and sleeve colors
while keeping your current table style and border. These choices carry over
to exported videos.

Creatures with summoning sickness have a thin purple edge and a **Zzz**
badge. Colored icons at the bottom left show flying, hexproof,
indestructible and other abilities, even when tapped. Power and toughness
stay centered and include any counters Arena reported on entry. Counters
sit below the card name. Attackers glow in their row with arrows showing
where they attacked. Hover over the creature to read the
full list. New recordings follow temporary grants and losses as Arena
reports them. Search **Actions** for an ability such as **hexproof** to
find recorded changes. Older games use printed abilities, keyword counters
and estimates for simple Aura and Equipment effects. Hover over the creature
to see which attachment grants an estimated ability. Older recordings can
still miss temporary effects from spells.

**Bookmark** (or the **B** key) pauses playback. Type an optional note and
press Enter or **Save** to keep the moment. Esc or **Cancel** discards the
draft. Each saved bookmark is a gold
pin on the bar under the table that jumps there when clicked, and the game
page and the Review page list a game's bookmarks with a link back to each. **Recorded** games use structured
events captured during play; older **Reconstructed** games use the saved
timeline and may have approximate board details. Replay runs in a desktop
browser; some games without enough saved events have no replay.

![Replay with turn seven selected for export and the Actions log open](docs/images/replay-player.png)

**Clip** pauses playback and highlights the current turn or your last selection.
Drag across the timeline in either direction to select a range. Adjust either
handle with the mouse or arrow keys, or move the playhead and press **I** for
the start and **O** for the end. **Clip this turn** selects the whole turn
at the playhead. Bookmarks still jump to a moment without changing the clip.
**Preview** plays through the last selected event and pauses there.
**Esc** leaves clip mode. **Clear** removes the selection.

**Export clip** opens **Export video** with your range selected. Export pauses
playback and renders an MP4 locally in the browser. You can also export the
whole game, start from the current moment or adjust **Custom clip** with the
event lists and **Set here** buttons. Closing the dialog or retrying an export
keeps your selection while this replay is open. Both events are included. The estimated
length includes a three-second hold on the last event. If the clip exceeds
20 minutes, shorten it or increase the speed.

Choose the pacing, size and quality, and include the action log beside the
table if you want it. The default is constant 30 fps. **Faster export** uses
a variable frame rate to store fewer copies of still images. Motion stays at
30 fps and pauses keep their full length. Leave this off if your editor needs
constant 30 fps. If the browser changes frame timing, the export automatically
retries at constant 30 fps.

Clips wait only for the artwork they show. Playback controls lock during
rendering. Finishing or cancelling returns you to the same spot and resumes
playback if it was playing. The game stays on your computer.

<img src="docs/images/replay-export.png" alt="Replay video export options" width="620">

Card artwork loads from Scryfall when needed, and video export depends on the
desktop browser's graphics and encoder support.

## Share a game

Every game page has a **Share** button beside **Watch replay**. It opens
**Share this game**. In **Settings → Sharing → Share options**, choose the tabs
you want in this browser. X, Bluesky, Instagram and YouTube start on. Threads
starts off. PDF stays available even if you turn every social tab off.

- **X**: up to three suggested posts written from the game (your note first), an
  editable box with X's character count, the `@tappstracker` line and
  `#MTGArena` as switches, **Copy text** and **Open X**. It shows how long the
  game's video runs at 1×, 2× and 4× against X's 2:20 limit and suggests a
  speed that fits; paste a YouTube link to add a `Full game:` line.
- **Bluesky** and **Threads** open a draft with your edited post. Attach the
  video there. **Instagram** offers **Copy caption**. On Instagram, choose
  **Create → Post**, select your video and paste the caption.
  On these three tabs, **Export clip** opens the replay with **Custom clip**
  selected. Choose the start and end events and save the MP4. A clip’s file
  name includes those event numbers. You can also select **Whole game**.
- **YouTube**: a title and a description, each with **Copy**, and **Open
  YouTube** for the upload page.
- **PDF**: a light or dark report of the game, downloaded as a file: the
  result and both decks, the opening hand, life by turn, the game's numbers and
  your notes, then every turn. For Best-of-3 with at least two games recorded,
  **Whole match** is selected by default. The report starts with a match
  summary followed by each game in order. Choose **This game** to export just
  the game you opened. The **AI Coach** switch includes all saved reviews for
  your selection. Turn it off to leave the reviews out of the PDF.

**Hide opponent's name** is on each time the dialog opens and keeps their name
out of posts, captions, YouTube text, PDFs and videos. The tracker replaces it in your note
with “my opponent” and removes it from their deck’s name too. Your own Arena name is never
added to anything; it is taken out of your note and left in your own deck's
name, which is yours. **Export video** opens the game's replay with the video
export ready at the suggested speed, its own **Hide opponent's name** box
ticked to match, so the video says "Opponent" wherever their name would show.
The video and the report use both decks and the date in their file names.
A whole-match PDF adds `-match`. When a game's event log and its turn count disagree, nothing shared
names a turn, and the report says where its turn table stops (or leaves out a
table that belongs to another game). You finish the post or upload in a new tab. A link that ends
in `?share=1` (`#/game/<id>?share=1`) opens a game page with the dialog showing.

<table>
<tr>
<td><img src="docs/images/share-game-x.png" alt="Share this game, X tab: video lengths against X's limit, suggested posts and the post box" width="250"></td>
<td><img src="docs/images/share-game-yt.png" alt="Share this game, YouTube tab: a title and a description, each with Copy" width="250"></td>
<td><img src="docs/images/share-game-pdf.png" alt="Whole-match PDF options with report preview and Download PDF" width="250"></td>
</tr>
</table>

## Share a deck

Every deck page has a **Share** button beside **Copy Arena Deck**. It opens
**Share this deck**. The same Share options apply here, except that YouTube
is for games only. Each social tab offers the deck picture and list.

- **X**: up to three suggested posts written from the deck page's own figures
  and filters (your record with the deck, your best and toughest matchup, your
  win rate on the play and on the draw), with the same box, character count,
  switches, **Copy text** and **Open X** as Share a game. A win rate is only
  given over five or more decided games; with fewer than three decided games
  the post just names the deck.

  Beside the post is **The deck**. X cannot take a picture from a link, so the dialog draws one: a
  1600×900 picture with the deck's name, colors, format, record and win rate,
  the main deck in stacks by card type (as Your Deck on a game page shows it)
  and the sideboard beside it. A deck too big for stacks, such as a 100-card
  Brawl deck, becomes a list with the commander whole. **Copy picture** puts it
  on the clipboard to paste into your post (where the browser allows it),
  **Save picture** downloads it, named after the deck and the day of its list,
  and **Copy deck list** copies the same Arena list as Copy Arena Deck. Cards
  whose image cannot be loaded are drawn as their name and cost.
- **Bluesky** and **Threads** open with the post filled in. Attach the saved
  picture there. For **Instagram**, save the picture and copy your caption,
  then choose **Create → Post** on Instagram.
- **PDF**: the [Deck Report](#deck-report-and-games-report) for this deck, with all its choices in the tab and **Download PDF** at the foot.

The picture shows the deck's newest list among the games the page is filtered
to, the same list Copy Arena Deck copies. It has no player's name in it.

<table>
<tr>
<td><img src="docs/images/share-deck-x.png" alt="Share this deck, X tab: the post on the left, the deck's picture with Copy picture, Save picture and Copy deck list on the right" width="400"></td>
<td><img src="docs/images/share-deck-pdf.png" alt="Share this deck, PDF tab: the Deck Report's choices and Download PDF" width="400"></td>
</tr>
</table>

## Deck Finder

Deck Finder shows your wildcard balance beside **Surprise Me** once the
tracker has seen it in Arena’s log. It checks the latest recorded balance
when you open Deck Finder or return to the tab. Browsing never scans your
collection. [Export your collection](#export-your-collection) is available
separately in Settings.

The Deck Finder lives **right inside the dashboard** — open it from the
"Deck Finder" button at the bottom of the sidebar or the menu bar entry. Pick
a site (AetherHub, magic.gg, Moxfield,
MTGO, TCGplayer, untapped.gg, or youtube.com) and a format or creator, and it lists matching decks in a
table of up to 15 results per page. Each list opens newest first by the date
shown (posted, updated, or event date). Ties keep their original order. Decks
without dates come last, so undated lists such as Untapped keep their ranking.
Click a column heading to change the order for that list.
A creator’s name appears in the heading.
Each row shows the title and available colors above the format and notes, with the date
on the right when available. Deck Finder uses the cards in each list to show
its colors, including Untapped variants. When the cards are unavailable, it
uses the site's color labels. Win rates, matches and placings have their own
sortable columns. Pick an event or archetype to see its decklists.
Open a deck and choose **Copy Deck List** to copy it in Arena's import format.
**Source** opens the original page. The selected deck appears beside the results with
its main deck and any sideboard, commander or companion section; hover a card
to see its image. The
**Deck Manager** actions below its title can save it to a named collection or
add it directly to Arena on a supported client when Arena is ready on Decks.
**Surprise Me** tries a random deck from recent results first. Deck Finder
keeps lists, event results and deck details in memory for up to ten minutes.
YouTube can reuse individual video decklists for up to 30 minutes. **Refresh**
checks the site again, including video descriptions. Switching sites stops
further batches of requests. Your own featured creators for AetherHub, Moxfield, TCGplayer, and YouTube are managed on the
**Settings** page (or in `deckfinder_config.json` at the top level of the
project folder). Everything it needs installs with the tracker; no separate
setup.

YouTube's **Creators** picker starts with **Hello Good Game**, **mtgjace**,
**PowderedCheeseAficionado** and **Sloth**.
It reads decklists from the latest 15 video descriptions without an API key,
cleans title emojis and set/platform suffixes, and adds the creator's short name, such as `(HGG)` or `(Sloth)`,
to the imported deck name. A video whose description has no list but links a
Moxfield deck shows that deck instead, loaded from Moxfield when you open it. Add another channel URL or `@handle` in Settings,
one creator per line.

![Deck Finder in the dashboard](docs/images/deck-finder.png)

## Deck Manager (beta)

Deck Manager is a local library independent of Arena's active roster and the
dashboard's played-deck statistics. Keep decks even after removing them from
Arena, with no library deck-count limit. Open it from the sidebar to organize
decks in collections, search by deck name, commander or notes, filter by deck
colors, browse revisions and recover decks from Trash. Add a list yourself, save one from Deck Finder, or
capture lists available in Arena's log. The
library works while Arena is closed and is included in tracker backups.

![Deck Manager with Saved Locally selected, collections and deck status badges](docs/images/deck-manager.png)

Hover over a deck to read its notes. For Brawl decks, hover over the commander’s
name beside the colors to preview the card. Open a deck to see the full commander
card alongside the list. On saved decks, use **Deck Info** to edit your notes.
If you change revisions or close a deck with unsaved notes, you can save,
discard your changes or keep editing.

**Copy deck list** works
with Arena's normal Import button on macOS and Windows; a full native backup
can also be downloaded for later restoration.

Select two decks and click **Compare** to see how much of the main deck they
share, the cards only one has, extra copies and the cards in both. To check
edits to one deck, open it and choose **Compare revisions**. Pick a different
revision under **Compare with** to change the comparison.

**Find duplicates** checks the whole Saved Locally or Arena tab, including
decks hidden by filters. It uses the latest saved revisions or the last
Arena read and skips incomplete lists and unknown cards. **Same cards** matches
quantities in every section even if the deck names and printings differ.
**Similar lists** shows the closest earlier match in name order when the lists
share at least 90% of the larger main deck, including commanders and companions.
Each group shows all copies together. **Same name** groups decks with
the same name and different lists. In a group of three or more, select any
two decks and choose **Compare**. With two decks, choose **Compare** directly.
Each deck with a repeated name keeps its letter while the dialog is open.
If you remove B from three identical copies, the refreshed group shows A
and C. Use the button under one deck and confirm which copy to keep. **Move to Trash** only affects your local library.
**Remove from Arena** saves and verifies a local backup first. If either
list has changed, compare the pair again before removing a deck.

![Saved deck detail with revision and Arena actions](docs/images/deck-manager-detail.png)

On Apple Silicon Macs and 64-bit Windows, explicit Deck Manager jobs can read
Arena's current roster, back up selected or all decks, move a deck into the
local collection or to Trash, restore an exact copy, and add an importable list.
Saved decks are marked **Exact copy** (read from Arena; it goes back exactly, with
card styles and deck art) or **Deck list** (just the cards, added as a new deck).
Click an Arena deck to see its cards as Arena last reported them, with when
Arena says it was last modified and played (both tabs can sort by these; the
Arena tab starts newest edit first, with your Arena favorites in their own section,
and a star on each Arena deck adds or removes it from Arena's favorites). The
dashboard shows transfer progress and asks for confirmation before removing
a deck from Arena; interrupted transfers have a reconciliation step. This
direct Arena integration is beta: it is tested on Apple Silicon Macs and
64-bit Windows, and other Arena client builds are refused until they are
checked.

After loading Arena, choose **Back up changes** to check every deck against
its current local backup. It saves new decks and changed copies, including
changes to styles, favorites or Arena dates. Like **Back up all**, this brings
a previously trashed backup back to Saved Locally and leaves the deck in Arena.

**Clean up** beside **?** finds decks you haven’t played or updated in at least
30, 90, 180 or 365 days. It uses the latest known play date from Arena and
tracked games, respects the current filters and skips known favorites and decks
without a play date. Sort by last played or deck name, then uncheck anything you
want to keep. Both the list and the confirmation show **Local** or **Arena**.

- On **Saved Locally**, choose **Trash Selected** and confirm to move those
  decks and their revisions to Trash. You can restore them there. Your Arena
  decks stay untouched.
- On **Arena**, load your decks first. Review the projected slot count and
  choose whether to keep a local backup, then click **Delete Selected**.
  With backups on, confirm **Move out of Arena** to save an exact copy before
  each removal. With backups off, confirm **Delete without backup** to permanently
  delete the selected Arena decks without adding a copy to Saved Locally or
  Trash. Existing local copies stay unchanged. Tapps holds a temporary recovery
  copy until it verifies the outcome, including after an interrupted transfer.

Both options keep your cards and game history.

![Deck Manager Arena tab with the current roster and backup controls](docs/images/deck-manager-arena.png)

The local library and **Copy deck list** remain available without direct Arena
access. Native jobs require a supported client on the Decks screen outside a
match.

## Buy on Paper

Want an Arena deck on the table? The green **Buy on Paper** button prices it in
paper and sends the list to a store. It sits next to the Arena export on three
screens:

- **Deck Finder** — in the selected deck's title row.
- **Deck Manager** — in a saved deck's header.
- **Deck page** — at the top, beside Copy Arena Deck, using the newest list you
  played (a Brawl commander included).

![Buy on Paper dialog comparing store totals, with board and basic-land options](docs/images/buy-on-paper.png)

The dialog lists every card with its price, per copy and per line. Untick the
cards you already own and the total updates as you go. The **Store** list on
the left shows what your selection costs at each store, marks the cheapest
complete one **Lowest**, and switches stores with a click:

| Store | Prices |
| --- | --- |
| Card Kingdom | Card Kingdom's own price list |
| Mana Pool | Mana Pool's own price list |
| TCGplayer | TCGplayer market prices via Scryfall (the default) |

Each store only shows its own prices. A card a store doesn't list shows a dash
and stays out of its total, so a cheaper-looking partial total never wins.
Arena-only cards (Alchemy) are labeled and left out; rebalanced `A-` cards are
priced as their paper originals.

**Options** narrow what you buy:

- **Board checkboxes** — Main Deck and Sideboard (plus Commander, Companion or
  Maybeboard when the deck has them) on one line. A deck without a sideboard
  shows Sideboard greyed out.
- **Include set codes** — asks the store for the printings priced here, where
  the store supports it; otherwise the store picks the printing.
- **Skip basic lands** — leaves out Plains, Island, Swamp, Mountain, Forest and
  Wastes.

The **Buy @** button (for example **Buy @ Mana Pool**) opens that store's cart
or deck import in a new tab with your list filled in; you review and check out
there. The tracker never records what you own or buy.

Tapps Tracker is an affiliate of all three stores, and its links carry its
affiliate codes: buying through any of them earns a small commission at no cost
to you, which helps pay for Tapps Tracker's development. The dialog says so at
its foot.

Card Kingdom's and Mana Pool's price lists are downloaded in the background the
first time you open the dialog, at most once a day (50–70 MB each, about 16 MB
kept on disk). **Settings → Buy on Paper** turns the feature off: it hides the
button everywhere, stops downloads and deletes the saved price lists. The
[Buy on Paper guide](docs/BUY_ON_PAPER.md) covers the price sources and store
links in detail.

## Export your collection

Arena's log does not provide the full collection, so the Settings page can
read it straight out of the running game's memory and export it as `.json`, `.csv`,
`.txt`, or an Archidekt-format `.csv` — ready to import into
[Moxfield](https://moxfield.com), [Archidekt](https://archidekt.com), and
similar sites. The scan finds your collection by the cards the tracker has seen
you play, so it unlocks after your first recorded game. Open Arena's Decks tab
once so the collection is loaded, pick a format, and the file downloads when the scan finishes (a copy also lands in
the tracker's data folder). On macOS an administrator prompt appears, since
reading another app's memory needs elevated access; the game itself is never
modified. The memory scan and export files stay local; Archidekt printing-ID
lookups use the Scryfall requests described below.

Settings can reuse a scan from the last five minutes. If the tracker can't identify
some entries, the file omits them and Settings shows how many it skipped.

The **Archidekt export** adds a Scryfall ID column to help identify printings.
Moxfield reads this format too. Exports combine copies with the same name
and set, so multiple artwork variants in one set share a row. The tracker
looks up missing IDs through Scryfall's batch API and caches them locally.
Rows without a matching ID can still import by name and set.

<img src="docs/images/export-collection.png" alt="Export MTGA Collection on the Settings page" width="584">

The memory-extraction technique is adapted from
[NthPhantom10](https://github.com/NthPhantom10)'s
[MTGA-collection-exporter](https://github.com/NthPhantom10/MTGA-collection-exporter)
— full credit to them for working out how to find the collection in Arena's
process memory.

## Backup & restore

Everything the tracker knows in one file: a snapshot of the game database,
`settings.json`, your Deck Finder creators and the overlay's preferences,
zipped into a `.tappsbackup` (about 15 MB for a thousand games). The card is
on the dashboard's **Settings** page.

<img src="docs/images/backup-restore.png" alt="Backup &amp; restore on the Settings page" width="876">

Pick a **backup folder** — the card offers the Google Drive, iCloud Drive,
Dropbox and OneDrive folders it finds on the machine, and nothing is created
on disk until your first backup lands there — then **Back up now**. Choose a
folder your sync client mirrors and the file turns up on your other computer
by itself; nothing in the tracker talks to a cloud service, so a USB stick or
an email works just as well.

**Automatic backups** starts off. Set an absolute backup folder and choose
Daily or Weekly to save your first copy when the app next checks between
games. The unified app checks after 30 seconds and then every five minutes.
It catches up on missed runs with one copy. Daily means a new local date,
weekly means seven calendar days since the last success. The dashboard-only
server runs no timer. Choose **Refresh status** to see the last verified date
and any failure. A failed export is retried at the next check.

Scheduled copies always exclude API keys. Before publishing a file, the
app checks its manifest and reads every archive entry to verify its checksum.
It keeps the newest 7, 14 or 30 automatic backups for this install and
database in the destination. Manual and safety backups stay. Changing the
folder turns the schedule off. Keep the folder private, as backups contain
your history and notes.

**Backup Files** lists what is in the folder with four actions on each:

| Action | What it does |
| --- | --- |
| **Open location** | Shows the file in Finder or Explorer. |
| **Restore** | Makes this computer match the backup. It tells you first what would change — *adds 7 games this computer does not have*, or *would drop 12 games recorded here*, which needs `REPLACE` typed — pauses the tracker, saves a copy of the current state (**Undo** puts it back), and brings an older snapshot up to this build's schema on the way in. Your dashboard port, window size and backup folder stay this computer's own. |
| **Merge** | Adds the backup's games to the ones already here and removes nothing — for history recorded on two computers. Back up once more afterwards and one file holds everything. |
| **×** | Deletes that backup file (never the database), after a confirmation naming it. |

**Travelling:** back up at home into the synced folder, restore on the laptop,
play the week, back up there, then **Merge** (or restore) at home — see
[QUICKSTART.md](QUICKSTART.md#back-up-or-move-your-history) for a walkthrough. The
backup carries your Deck AI key unless you untick *Include API keys*.

## Opponent deck names and Matchups

The tracker names the opponent's deck from the cards they showed: "Mono-Green
Landfall" where it used to say "Mono-Green". It compares their cards with the
current meta decks of each Arena constructed format and, failing that, with
archetype rules and the deck's colors and card types ("Azorius Control"). Under
three cards that aren't lands, the deck keeps its color name. The name shows on
Game Detail (with where it came from), the Live Scoreboard, the overlay's
opponent panel, the Stream Kit opponent widget and replays. In Brawl the commander stays the name, with the deck type beside it.

Every name is colors plus a type: "Mono-Red Aggro", "Azorius Flash", "Orzhov
Lifegain". A Bo3 match gets one name, games recorded before this feature are named in the
background, and a name, once given, is never swapped for a vaguer one.

The Overview's **Matchups** section sits right after Decks. It remembers
which of four views you last used.

- **Decks** highlights your most frequent opponent deck and your best and
  toughest matchups. The latter two need eight decided games. The grid shows
  one row per opponent deck, its colors, where its name came
  from (Meta list, Archetype, Deck type or Deck AI) and a bar for how often you
  face it. The columns are all your decks together, then your seven most played
  decks. Each cell is your win rate over your record, on a green or red tint that
  gets stronger as games add up; under five decided games the rate is in brackets.
  Every column sorts, and you can search by opponent deck. Decks of one archetype
  share a row ("Mono-White Lifegain" and "Orzhov Lifegain" are both **Lifegain**;
  Aggro, Midrange, Control, Ramp, Combo and Tempo keep their colors, so "Azorius
  Control" stays apart from "Dimir Control"). **Group: Archetype | Exact name**
  beside the search box shows every name on its own row instead.
  Choose up to seven columns with **Compare decks**. Click a cell to see that
  matchup or use its sideboard icon to open the guide.
- **Colors** groups games by the opponent colors you saw. Filter by number of
  colors, compare decks or expand a row to see which archetypes you faced.
  Click a deck cell to open those games in All Games with your filters.
- **People** lets you search everyone in view or show just the opponents you
  faced more than once. The last five results count matches, newest on the
  right. The last known constructed deck links to its matchup.
- **[Personal Meta](#personal-meta)** compares how often you face each archetype
  and how often you win against it across two periods.

![Matchups on the Overview: Most faced, Best and Toughest matchup, then opponent decks against your decks](docs/images/matchups.png)

Each opponent deck has its own page. Click one (its name, a cell or a tile) to see
your record against it, on the play and on the draw, in ranked and casual queues,
in Best-of-1 and in Best-of-3 (with your match record and games 1, 2 and 3 apart)
when you played Bo3, your decks against it, the cards that deck played against you in the
most games (from three games), with the art of the first behind the page's header, and
your last 30 games against it in a sortable table with the same columns as Recent Games.
For a group like Lifegain, each variant shows its own colors, game count, record
and win rate. Select a variant to open its games with the same filters. On a game's page, the opponent's deck name links to its matchup page. The page's address holds the deck and the filters, so it
opens the same in a new tab or from a bookmark, and the browser's Back button returns
to the Matchups section with its view, grouping, sort, page and search as you left
them.

![Lifegain matchup with variants, play and draw results, your decks and frequently seen cards](docs/images/matchup-page.png)

Each deck page has a **Matchups** section that looks like the Overview's, for that
deck alone: by opponent deck (with Bo3 game 1 and games 2–3 split out when Bo3 matches
are in view; a deck opens its page with this deck as the filter), by color (with the
Best Against and Worst Against cards), and by commander for a Brawl deck.

Games where the opponent only has a color name count as **Not named** and sit at the
bottom. Click **Not named** or the unnamed game count below the table to
see every distinct opponent card you saw, with lands on a separate line.
The list starts with games where you saw more than two distinct cards.
Change the number, choose **Exclude lands from count**, or **Show all games**.
Hover over a card to preview it.

Use **Game details** to investigate or **Name deck** to see suggestions for
the selected colors. For example, selecting **Midrange** for black and green
gives **Golgari Midrange**. Choose **Show all** to browse types from A to Z,
or type your own. **Save name** applies to the whole match. You can change
it again on the game page.

**Fixing a name.** A name read from a few cards is sometimes wrong. Both fixes use
the same editor: pick the colors, type the deck type (up to 30 characters, with
suggestions from the format's decks and the types you have used before) and see the
name it will read.

- **Change** on a game page (Opponent Deck, constructed games) names the
  opponent's deck for that match, every game of it. Your name comes before every
  other and is never replaced; **Use the automatic name again** undoes it.
- **Rename** on an opponent deck's page renames that name everywhere, for the games
  you have and the ones to come, except games you named yourself. It is a rule, not
  a rewrite: **Settings → Deck naming** lists your renames, and removing one brings
  the old names back.

<img src="docs/images/deck-type-change.png" alt="Opponent Deck editor with the selected colors, type and suggested name Abzan Lifegain" width="900">

Your names and renames stay on your computer. Backups carry the renames, and Reset
tracker data clears them.

The names come from one file that the tracker downloads from the project's
[MTGA-Tapps-DeckNames](https://github.com/pattont/MTGA-Tapps-DeckNames) repository on
GitHub at most once a day; the app also ships a copy, so it
works offline and before the first download. Nothing about your games is sent.
**Settings → Deck naming** turns the download off; naming goes on with the copy
you have. The file is built from [untapped.gg](https://untapped.gg) ladder data
and the archetype rules of [MTGOFormatData](https://github.com/Badaro/MTGOFormatData)
(MIT license), with thanks to both. The [deck names guide](docs/DECK_NAMES.md) covers how a name is
chosen and how the file is made.

### Personal Meta

Open **Matchups → Personal Meta** on the Overview or a constructed deck
page. The view follows the page's deck, format and date filters. With All time
selected, pick 7, 30 or 90 days here. The previous period covers the same number
of calendar days immediately before those dates. Filter by format, ranked or casual play, and Best-of-1 or
Best-of-3. Under **Ranked**, choose **Your rank** to see games at a particular
rank. The tracker uses the last rank recorded before the game during the
same run. **Unknown** includes games without that reading.
Each game counts once. This view covers constructed formats
with archetype tracking and excludes Brawl and Limited.

Choose **Ladder comparison** to compare your ranked matches with a dated
Untapped.gg sample for the same format, match type and rank. A **+5 pp**
difference means you faced that archetype five percentage points more often
than its share of the sample. Choose **Only decks I haven’t faced** to see
what you might be missing. Expand an archetype to compare your decks.
**Best deck** requires five decided matches against that archetype.

The sample covers reported archetypes from Bronze through Platinum. It
counts each Best-of-3 match once. Your matches must have a recorded rank at
the start and fall within both the sample window and your page dates.
The ladder column always covers the full sample window. Unnamed matches
count toward field share totals. A missing ladder entry shows a dash.
The comparison runs locally using a bundled snapshot and newer samples
from deck naming updates. Your match history stays on your computer.

![Personal Meta with Lifegain expanded to compare your decks across two periods](docs/images/personal-meta.png)

**Field share** is the percentage of your games against each archetype.
Each period shows the count and percentage of games against unnamed decks.
These games count toward your record and field shares. Only named archetypes
appear in the table and highlights. Click an unnamed count to inspect the
games. If every game has two or fewer distinct opponent cards, choose
**Show all games** to see them. **Win rate** uses decided games only. Sort by **Win rate change** to
see where you improved or slipped. Both changes use percentage points, so
going from 40% to 55% is +15 pp. A dash means there is no comparison.
Parentheses flag fewer than five decisions in a period.

Search by archetype or variant. Expand a row for your decks' records and links
to the matchups by queue. The matchup pages cover all ranks and match types
in the linked queues. A deck needs five decided games against that archetype
to qualify for Best deck. Select it to open the pairing.

**Faced more often** and **Faced less often** show the biggest changes in
the share of your games against each archetype. For example, facing Lifegain
in 7 of 77 games (9.1%) is more frequent than 14 of 166 games (8.4%).
Your record against Lifegain is shown separately. An archetype needs at
least five games in the period with the higher share.
**Trouble matchup** highlights a rising archetype with a losing record over
at least five decided games, prioritizing the most losses. The same archetype
can earn both labels. **New** and **Disappeared** compare these two periods
only. A period with no games cannot establish a change.

The gold bars in the table compare current field shares. The most common
named archetype fills its bar, even when a search hides it.

Expand **Bo3 sideboard plans** to see each of your decks paired with the
named archetypes you faced in Best-of-3 this period. Missing plans and lists
that changed since saving appear first. Select a pairing to open its guide.

### Sideboard guide

An opponent deck's page has two tabs: **Overview** and **Sideboard guide**. The guide
holds your own plan for one of your decks against that opponent deck: the cards you
bring in and take out, and a note (play/draw differences go there). A plan covers every
deck of the archetype ("Lifegain" covers "Orzhov Lifegain" and "Mono-White Lifegain").
Pick your deck at the top; the tab starts on the deck you last saved a plan for, or
the one you played most in Best-of-3 against it.

Beside the plan, your Best-of-3 record in finished matches: game 1 and games 2–3, on
the play and on the draw. Below it, **What you boarded**: every card you swapped
between game 1 and a later game of the same match, how often, and your record in those
games. A plan line says how often you actually made that swap. **Start from your last
match** fills a new plan with that match's swaps, and **+ Add** puts one swap in.

When your decklist changes the plan stays, and lines that no longer fit are marked.
Plans stay on your computer: backups carry them (a merge keeps yours when both have
one) and Reset tracker data keeps them. Between games in Arena, the
[overlay](#the-panel) shows the plan. The [sideboard guide reference](docs/SIDEBOARD_GUIDE.md)
covers the details.

![Sideboard guide comparing your saved plan with suggested swaps and the reasons for them](docs/images/sideboard-guide.png)

## AI deck identification (optional)

**Deck AI is off by default.** In **Settings → AI**, choose your provider,
enter its API key and pick a model. Tapps shows what automatic deck naming
would cost per game and for 100 games. Save the provider and turn on **Deck AI**
if you want automatic naming. Saving a key alone keeps the switch as you left it.
You can use AI Coach with Deck AI off.

After each tracked game where you saw at least three distinct opponent cards,
Deck AI asks the model to identify the opponent’s deck. It sends those card
names and colors along with a list of deck types. Your own deck, account and
game log stay private. This normally takes one background request. A retry
can add to the cost. The game page uses the answer when the
[deck names](#opponent-deck-names-and-matchups) file has no fixed name for
the deck. The live scoreboard still makes its guesses locally.

The Model dropdown is never a fixed list that goes stale. Once a key is
entered, the tracker asks that provider which models your key can use right
now (listing models is free) and shows them newest first, so new models
appear as soon as the provider releases them; **Refresh** asks again. Leave it
on **Default** and the tracker uses a current, low-cost model for that
provider, which moves forward with tracker updates. A link opens the
provider's model page for comparing them, and you can type a model name
instead. The choice is saved to `settings.json` at the top level of the project
folder (installed builds keep it in the app data folder), and your key is only
ever sent to the provider you chose. Without a key the feature simply stays off.

### A model on your own computer (Ollama or LM Studio)

Pick **Ollama (local)** or **LM Studio (local)** as the provider to run the
identification on your own machine: no key, no bill, and the card names never
leave the computer. A dialog first explains what to expect, since a small local
model is not a hosted one:

- **It has to be running.** Start Ollama, or LM Studio with its local server on,
  and download a model. While it isn't running, games are saved as usual and the
  opponent's deck keeps its colour name.
- **Rougher labels.** Small models know fewer Arena decks and newer cards. A
  general chat model of about 7–14B parameters works best, and a label naming a
  colour the opponent never showed is thrown away, as for every provider.
- **Speed and memory.** The request runs after each game on the same computer as
  Arena. With Apple silicon or a graphics card an 8B model answers in a few
  seconds; without one it can take 30 seconds or more and keep the computer busy
  while the next game loads. An 8B model needs about 5–6 GB of free memory. The
  tracker waits up to three minutes, since a model loads on its first request.
- **Skip "thinking" models**, which take many times longer for one short answer
  (their reasoning is stripped from the label if they write it out).

The **Server address** defaults to `http://localhost:11434/v1` (Ollama) or
`http://localhost:1234/v1` (LM Studio); point it at another computer on your
network to use that one's GPU, or at any other OpenAI-compatible server. **Load
models** lists what the server has downloaded and picks the first one; there is
no default model, because none suits every computer. The optional API key is only
for a server that asks for one. `python3 scripts/test_deck_ai.py` runs your
recent games through the chosen model and prints how long each answer took.

<a id="review-your-losses"></a>

## Review your wins and losses

After each recorded win or loss, the desktop app shows your Arena deck name,
the opponent's deck and both decks' colors when known. Check your mulligans,
game duration and any flood or mana screw detected, even on a win. Pick or
add reasons, write a note or mark **Nothing to learn**. In constructed games, the yellow pencil lets you
correct the opponent's deck type and colors for that match. **Save** records
your edits together. **Skip** asks before discarding changes. Drag the header to move the
review or click **−** to minimize it. If you return to the lobby while editing,
the review stays where you left it. If a different match's review replaces
your draft, close that review and choose **Games → Resume Game Review**.
In **Settings → Features → Post-game review**,
just below **In-game overlay**, you can turn the window off or preview a sample
win and loss with your saved reasons. The two features work independently.

In Best-of-3 the window shows the match score. You can skip the first prompt
and review the series at the end. The small **Resume review** button is
draggable too. Click it to return to your note in the same spot.
The next result reopens the review on the latest game.
After the second recorded win or loss, switch between game tabs to give each
game its own reasons and note. **Save all** saves every edited tab together.

<img src="docs/images/post-game-review.png" alt="Post-game review with the first two games of a match, a selected win reason and a note" width="452">

**Review** in the dashboard's sidebar goes through your losses one at a time:
each card shows what the tracker knows about the game, and one click on a
reason (Misplay, Bad keep, Mana screw, Tilted and the rest, or your own words)
files it. **Game details** on a card opens a recap over the page (the kept
hand, life by turn and every turn's plays) to help you remember the game, and
steps to the next loss. Beside the list, **What repeats** puts what you said
next to what the tracker saw on its own, against the period before. A
**Losses | Wins** switch turns the page to your wins: never a backlog, it
opens on the wins the tracker picks out as worth a look, with reasons of their
own. An **Opp** color picker narrows either side to games against one color
combination. Game Detail's **Review** section has the same reasons, and both list
the moments you bookmarked live or during replay. Live bookmarks start as
**To review**. Use **Open in replay** to revisit a moment, **Mark reviewed**
to keep it as reviewed, or **Remove** to discard it. Every reason can be renamed,
hidden, deleted or added in **Settings → Review reasons**, for losses and for
wins. The [Review guide](docs/REVIEW.md) covers what counts as
reviewed and where the reasons are kept.

![Review, losses: one mark per loss, a card per loss with reasons to click, and What repeats beside them](docs/images/review.png)

Switch to **Wins** for close games and other wins worth revisiting. Open **Game details** to see the play in context.

![Review, wins: the wins worth a look, each with why the tracker flagged it](docs/images/review-wins.png)

<details>
<summary>See a saved Coach answer inside Game details</summary>

<img src="docs/images/review-game-details.png" alt="Game details with the expanded Coach answer, key plays, opening hand and review controls" width="640">

</details>

## AI Coach (optional)

The AI Coach reads your games and tells you what it sees, using the same provider as
Deck AI: your own key (OpenAI, Anthropic, Google or xAI) or a model on your
computer (Ollama or LM Studio). Nothing is sent until you click.

Start with an inexpensive model. **Settings → AI** shows what a typical review
costs. You can **Set a monthly limit** across all hosted keys. The field starts
at $10 and the limit takes effect only when you save it. Hosted reviews and
automatic deck naming pause when this tracker's priced requests reach the limit.
Local models still work. The last request can take you over, and unpriced requests
do not count. See [how the limit works](docs/AI_COACH.md#monthly-spending-limit).

- **On a game.** In **AI Coach and Review**, leave the question blank for a general
  review, pick a shortcut or ask about a decision. You can focus on bookmarked turns.
  Notes, reasons and bookmark text are optional and start off. The saved answer
  highlights key decisions, alternatives and tradeoffs. Open a moment to check
  the evidence or jump to the timeline or replay. The Review page shows the same answer.
- **On a completed Best-of-3.** The Coach opens on **Entire match**. Compare the
  swaps between games, inspect each decision and see separate suggestions for
  the play and draw. Choose **Shorter log** to reduce the request or **This game**
  to focus on one game. The [saved match review](docs/AI_COACH.md#best-of-3-match-review)
  opens from any game in the match.
- **On your losses.** Review the last 5, 10 or 20 losses for a deck or matchup.
  Choose all history, the page's filters or the latest list. Compare patterns with
  counts from recent wins and open the games behind each pattern.
- **A sideboard plan.** The **Sideboard guide** checks suggested swaps against your
  list. When the answer includes separate play and draw plans, choose one to save.
  You can edit the swaps first.

The page shows the destination, size and estimated cost before you ask.
**What is sent** shows the exact text. Check any writing you include for personal details.
The tracker removes known player names from free text and stops the request if its
check still finds one. **Settings → AI** shows request history and estimated costs.
For local providers, check the server address. The tracker records no hosted fee for them.

It is optional. **Settings → AI** has one switch that turns every AI feature
off (Deck AI included) and a switch for each feature; off, no AI button or
section is shown and nothing is sent to any provider.

The [AI Coach guide](docs/AI_COACH.md) covers what is sent, what it
costs, the checks on each answer and the settings.

Choose **Show the full answer** to see how each numbered point on the life
chart connects to a decision. Here the player asked whether to cast Burst Lightning on Liliana
before attacking. The Coach explains the tradeoff and links to turn seven
so you can replay the decision.

![Full AI Coach answer with two takeaways, the turn-seven life chart marker and the replay link](docs/images/ai-coach.png)

On a deck page, choose the losses to review and check the estimated cost.
Expand **Games reviewed** and **Draws, comparisons and review limits** to see
which games support the advice and how those losses compare with your wins.

![AI Coach comparing recent losses with wins and suggesting what to try next](docs/images/ai-losses-review.png)

![AI settings with a monthly spending limit, provider prices and individual review switches](docs/images/settings-ai.png)

## Deck Report and Games Report

Both reports are generated on your computer. Opponent names start hidden.
PDFs support light and dark themes. You can also export a Games Report as CSV.

**Deck Report.** Choose **Deck Report** on All Decks or All Games, or open
**Share → PDF** on a deck page. Select one deck or all decks and choose a
date range or your most recent 10, 25, 50 or 100 games.

The first page summarizes your record, matchups and draw quality. A report
for one deck also includes its list, mana curve and card types. Compare
combat and resources, then review each game with its notes and reasons.
Best-of-3 games stay together. You can include turn tables and saved Coach
answers without sending another request.

**Games Report.** Open **Games Report** on All Games to export the games
matching your filters across all pages. Choose a period or your newest games,
then all results, wins or losses. To pick specific games, use **All Games → Edit**
or the checkboxes in **Review**. Switching formats keeps your selection and privacy settings.

- **PDF** opens by default. Choose a summary, a game list or both. For up to
  25 handpicked games, you can also include individual game pages.
- **CSV** downloads one spreadsheet row per game. Best-of-3 games share a
  match ID and have separate game numbers and results. Notes and saved
  Coach answers stay out of the CSV.

<table>
<tr>
<td><img src="docs/images/deck-report-settings.png" alt="The Deck Report dialog: deck, which games, privacy and look on the left, what to include on the right" width="480"></td>
<td><img src="docs/images/game-report-settings.png" alt="Games Report with PDF and CSV options, game filters and opponent privacy" width="280"></td>
</tr>
</table>

## Delete games and decks

**Edit** on **All Games** puts a box beside every game; tick the ones you want
gone and **Delete**. A confirmation lists each game and what goes with it (your
notes, review reasons, replay bookmarks and AI Coach answers). A Best-of-3 goes
whole. **Edit** on **All Decks** deletes a deck from the tracker: all of its
games, its sideboard plans and its AI Coach answers; the deck stays in Arena
and in Deck Manager. Every delete saves a backup first (Settings → Backup &
restore brings it back), and nothing that is being played can be deleted.

## Quick start

> [!CAUTION]
> **The tracker cannot see your games unless "Detailed Logs" is enabled in
> MTG Arena.** If everything looks fine but no games ever appear, this is
> almost always why. In Arena: gear icon (top right) → **Adjust Options** →
> **Account** → check **"Detailed Logs (Plugin Support)"** → restart Arena.
>
> <img src="docs/images/detailed-logs-setting.png" alt="Enable Detailed Logs (Plugin Support) under Account in MTG Arena's options" width="600">

[Download Tapps Tracker](https://github.com/pattont/MTGA-Tapps/releases/latest)
or visit [tappstracker.com](https://tappstracker.com). On Mac, open the DMG and
drag **MTGA Tracker** to Applications. On Windows, run the file ending in
`-setup.exe`. A portable Windows ZIP is also available.

Start the tracker before you queue, then open **Live Scoreboard** from the
menu bar or system tray. See the [Quick Start Guide](QUICKSTART.md) for
installation warnings, your first game, backups and running from source.

**Upgrading from 0.8.0?** Choose **Restart to update** when prompted.
Look under **Settings → Review reasons → From your tags** for converted tags.
[Read the upgrade notes](QUICKSTART.md#upgrading-from-080).

## What isn't tracked

Some game modes are left out of your saved stats by default, because
mixing them into constructed analytics would skew win rates and draw math:

- **Jump In!** (`Jump_In_*` events)
- **Midweek Magic** (`MWM_*` events)
- **Momir**
- **Welcome Deck Duels** (pre-made deck vs pre-made deck)
- **Practice games against Sparky** (the Arena bot) — this includes bot
  Color Challenges; Starter Deck Duels against human opponents ARE tracked

Want them anyway? Switch them on in **Settings → Saved game modes**, and
their games are saved like any other from the next game on. A Momir event run
as Midweek Magic needs both switched on.

Direct Challenge games against a friend are saved by default, and the
**Challenges** page (in the sidebar, below Formats) shows your record against
each friend and every game you played. When a friend is helping you test a deck
rather than playing to win, switch off **Direct Challenge** in the same Settings
card and those games stay out too; switch it back on when you play them for real.

Games the tracker joined mid-way are never saved (it has no reliable
opener or draw data for them).

These games still display live in the tracker window (with a note that
they won't be saved), and the in-game overlay works in them like in any
other game — a practice game has a library and draw odds too. Only the
history stays out: nothing from them lands in your stats.

## Data & privacy

Game history stays in local SQLite. Stored logs are scrubbed of tokens and
personal paths before persistence. Gameplay tracking reads `Player.log`.

Two optional features work inside the running game, and only when you start
them:

- **Collection export** reads Arena's process memory to find your collection.
  It only reads.
- **Deck Manager's Arena actions** (beta) attach to Arena with
  [Frida](https://frida.re) to read the deck roster and, when you ask, add,
  restore, favorite or move decks to Trash. Arena saves each change the way it
  saves any deck edit.

Frida ships in every macOS and Windows build whether or not you use these
features, which is the most likely reason an antivirus or sandbox flags the
tracker.

Network requests are limited to the features that use them:

- The dashboard, overlay and Stream Kit widgets fetch card art from Scryfall. The dashboard also
  uses Scryfall's batch API for missing mana costs; Archidekt collection
  exports use it for printing IDs and cache the results locally.
- The tracker downloads a small signed update manifest from GitHub Releases
  shortly after start and every six hours (off in **Settings → Updates**), and
  downloads the new version from GitHub when one is available.
- Deck Finder requests the public decklist sites you browse.
- Buy on Paper asks Scryfall for TCGplayer prices and downloads Card Kingdom's
  and Mana Pool's public price lists at most once a day (it can be turned off
  in Settings). Your list goes to a store only when you click **Buy**.
- Deck naming downloads one file from GitHub,
  `https://raw.githubusercontent.com/pattont/MTGA-Tapps-DeckNames/main/deck_names.json`,
  at most once a day, and sends nothing but that request (off in
  **Settings → Deck naming**).
- Enabled AI deck identification sends revealed opponent card names and colors
  plus deck types to your chosen provider after a qualifying tracked game.
- The [AI Coach](#ai-coach-optional) sends one request to your chosen
  provider each time you click for one, with no player names in it (the
  [guide](docs/AI_COACH.md) lists what is sent). While AI is on with a
  hosted provider, model prices are looked up from the public models.dev list
  (or LiteLLM's) when you open Settings or pick a model, at most once a day for a
  price already known. Entering a key or picking a model in the form can start
  a price lookup before you save. **Settings → AI** turns all of it off.
- Share links open in a new tab on click. X, Bluesky and Threads receive
  your draft text in the link's address when you open the composer. You
  paste text yourself on Instagram and YouTube. Tapps never uploads files
  or publishes posts. The PDF
  report fetches its card images from Scryfall by printing (set and number) or
  card name, nothing else about the game.
- Deck sharing uses the same links. The deck picture is drawn in your browser. Card images the tracker does
  not already know are asked of Scryfall by card name, in batches, never one
  request a card.

Normal card identification uses Arena's own local card database
(`Raw_CardDatabase_*.mtga`, found through Arena's log header and Steam/Epic
locations, or `MTGA_DATA_DIR`). Unresolved IDs display as `Card #<id>`.

Where things live:

- Arena log — `~/Library/Logs/Wizards Of The Coast/MTGA/Player.log` (macOS),
  `%USERPROFILE%\AppData\LocalLow\Wizards Of The Coast\MTGA\Player.log` (Windows)
- Source runs — `data/mtga_tracker.sqlite3`, with `settings.json` and
  `deckfinder_config.json` at the top level of the project folder
- Installed builds — `~/Library/Application Support/MTGA Tracker` (macOS),
  `%LOCALAPPDATA%\MTGA Tracker` (Windows), fully independent of the repo

The unified launcher prevents source and installed trackers from running at the
same time for one OS user. Never copy a live database while a tracker owns it —
use SQLite's backup API for migrations.

**Backups** are local files too: a backup goes where you point it and is
copied onward only by whatever sync client owns that folder — see
[Backup & restore](#backup--restore). It carries your Deck AI key unless you
untick *Include API keys*.

## Code signing policy

Windows releases are moving to free code signing provided by
[SignPath.io](https://about.signpath.io/), certificate by
[SignPath Foundation](https://signpath.org/). The project has applied; until
signing is in place, Windows builds are unsigned and Windows may warn about
them (see [QUICKSTART.md](QUICKSTART.md)). macOS builds carry the project's
own self-signed signature and are not notarized by Apple.

- **What gets signed:** only the Windows release files built from this
  repository by its [GitHub Actions release workflow](.github/workflows/release.yml):
  `MTGA Tracker.exe`, the overlay's `tapps-overlay.exe` and
  `MTGA-Tracker-<version>-setup.exe`. Third-party libraries they include
  (the Python runtime, Qt, Frida) are shipped as their projects publish them.
- **Committers and reviewers:** [Travis Patton](https://github.com/pattont).
  Changes from anyone else arrive as pull requests and are reviewed before
  merging.
- **Approvers:** [Travis Patton](https://github.com/pattont) approves each
  release's signing request by hand, after checking the draft release built
  for that tag.
- **Privacy:** see [Data & privacy](#data--privacy). The app has no telemetry
  and no account; its network requests are the ones listed there, each made
  for the feature that needs it.

## The dashboard

`mtga-tracker-app` serves it and opens it in your browser automatically unless
**Settings → Startup → Open dashboard on launch** is off or `--no-browser` is
passed for that run.

| Route | What you get |
| --- | --- |
| `#/` | Overview: metrics, best deck, trends, ranked progress, recent games, decks, matchups, Brawl |
| `#/live` | Live Scoreboard: the current game, today's record and games, play-by-play |
| `#/deck/<name>` | Deck drill-down: cards, mulligans, versions, land stats, streaks, matchups, vs-colors, commanders; Share |
| `#/game/<id>` | Game detail: draw quality, life chart, opening hand, your deck, the AI Coach and your notes, timeline; Share |
| `#/card/<name>` | Card drill-down: by-deck performance, repeat draws, opener impact |
| `#/games` | Every tracked game with advanced search, deck, color, format and date filters. Edit to delete games, Deck Report and Games Report |
| `#/decks` | All Decks: every deck with games, filtered the same way; Edit to delete a deck, Deck Report |
| `#/review` | Review: your losses (and wins, `result=wins`) one at a time with one-click reasons, and what keeps coming back (deck, format and `days=7\|90\|all` in the address) |
| `#/opponents` | Everyone you've been paired against; `#/opponent/<name>` for one opponent |
| `#/matchup/<name>` | One opponent deck: your record against it, your decks against it, the cards it played, your latest games and the Sideboard guide (`?group=1` for an archetype group, plus the Overview's filters) |
| `#/replay` | Replay (beta) list; `#/replay/<id>` plays a completed game and can export video |
| `#/deck-finder` | Deck Finder: browse, export or save decklists from creators and sites |
| `#/deck-manager` | Deck Manager (beta): saved collections, revisions, Trash and supported Arena transfers |
| `#/settings` | Tracker status, startup, updates, saved game modes, overlay, post-game review, Buy on Paper, creators, Deck naming, AI (provider, Deck AI and the AI Coach's switches, costs), review reasons, scheduled backups, restore and collection export |
| `#/stream-kit` | Stream Kit: every widget's options, link, Copy link and Preview |
| `#/challenges` | Challenges: your Direct Challenge games and record against each friend |
| `/stream.html?widget=` | A Stream Kit widget (links built on the Stream Kit page, `#/stream-kit`) |
| `#/audit` | Database health findings |
| `#/reset` | Reset tracker data: what a reset deletes and keeps, and the reset itself |

JSON API: `GET /api/snapshot`, `/api/live`, `/api/overlay`, `/api/deck`,
`/api/deck/share`, `/api/mana-odds`, `/api/game`, `/api/game/share`, `/api/card`, `/api/cards?q=`, `/api/games`, `/api/decks`, `/api/opponents`,
`/api/opponent`, `/api/personal-meta`, `/api/personal-meta/unnamed`, `/api/matchup`, `/api/matchup/sideboard`, `/api/sideboard-plans`, `/api/replay-bookmarks`, `/api/deck-types`, `/api/deck-renames`, `/api/coach-report`, `/api/review`, `/api/ai-review`, `/api/ai-usage`, `/api/paper-prices`, `/api/update`, `/api/version` — analytics reads are GET requests. POST
actions save game notes
(`/api/game/annotation`), review reasons (`/api/game/reasons`, `/api/review/reasons`), opponent deck names (`/api/game/deck-name`,
`/api/deck-renames`, `/api/deck-renames/remove`), sideboard plans (`/api/sideboard-plans`),
replay bookmarks (`/api/replay-bookmarks` and its subroutes), backup schedules
(`/api/backup/schedule`) and settings (`/api/settings/*`), delete games or
decks after a backup (`/api/games/delete`, `/api/decks/delete`), ask for
or delete AI Coach answers (`/api/ai-review/*`), run Deck Finder
jobs (`/api/deckfinder/*`) or its terminal launcher
(`/api/deck-downloader/launch`), and export a collection
(`/api/collection/export`). `/api/db/reset` clears the analytics database
only with an explicit `{"confirm": "RESET"}` body and takes a backup first; it
refuses while MTG Arena is open or a game is in progress.

## Command-line tools

Everything above runs from the menu-bar / tray app; all of it is also
available from a terminal.

**Run from source:**

```bash
python3 -m venv venv && source venv/bin/activate
pip install -e '.[dev,gui]'
(cd ui && npm ci && npm run build)
mtga-tracker-app        # tracker + dashboard (with the Live Scoreboard), one command
```

| Command | Purpose |
| --- | --- |
| `mtga-tracker-app` | Menu-bar / tray app: tracker + dashboard + overlay |
| `mtga-tracker-app --no-gui` | Tracker + dashboard in one terminal, no menu bar |
| `mtga-tracker-app --no-browser` | Start normally without opening the dashboard browser tab this time |
| `mtga-tracker` | Console tracker only |
| `python -m mtga_tracker.dashboard` | Dashboard only (`http://127.0.0.1:8765`; build `ui/` first: `cd ui && npm install && npm run build`) |
| `python -m mtga_deck_downloader` | The Deck Finder as a terminal UI (installed builds: `MTGA Tracker --deck-finder`) |
| `python -m mtga_tracker.backup export [folder] \| inspect <file> \| restore <file> \| merge <file> \| delete <file> \| list \| folders` | Back up to / restore from a `.tappsbackup` (what Settings → Backup & restore does) |
| `python -m mtga_tracker.db_audit [--repair]` | Database consistency audit / safe self-repair |
| `python -m mtga_tracker.draw_quality --card "Llanowar Elves"` | Draw-quality & flood/screw report |
| `python -m mtga_tracker.payload_dump <game_id>` | Print a game's archived raw payloads as JSON |

For the source overlay, install Rust and run `scripts/build_overlay.sh` on
macOS or `scripts\build_overlay.ps1` on Windows; see the
[overlay guide](overlay/README.md).

Port busy? Use `--port 8766`, or open the dashboard served by the running
tracker. Quit an existing instance from its menu only when tracking can stop.

Ready-made SQL reports live in [`data/_queries/`](data/_queries/README.md):

```bash
sqlite3 data/mtga_tracker.sqlite3 < data/_queries/WinRateByDeck.sql
```

**Build the installers yourself:**

```bash
# macOS app / DMG
scripts/build_macos_app.sh          # dist/MTGA Tracker.app
scripts/build_macos_app.sh --fast   # local iteration with native app identity
scripts/build_macos_installer.sh    # dist/MTGA-Tracker-<version>.dmg
```

Direct `python -m mtga_tracker.app` launches are owned by the Python
interpreter, so macOS menu-bar managers may label their icon **Python**. The
app bundle identifies the same process as **Tapps Tracker**; use the fast build
above when checking menu-bar behavior from current source.

```powershell
# Windows exe / zip / setup.exe
powershell -ExecutionPolicy Bypass -File scripts\build_windows_app.ps1
```

Both include the in-game overlay, which needs Rust
(`scripts/build_overlay.sh` / `.ps1` build it on its own).

## Development

On macOS, full pytest runs share one slot across worktrees and check localhost
access before starting. Run individual test files while editing. Use
`python3 scripts/heavy.py -- npm --prefix ui test` to share the slot with
frontend checks. Local Vitest runs default to two workers.
See [coordinating local tests](AGENTS.md#coordinating-local-tests-across-sessions)
for the command list and how to handle a busy slot.

```bash
pip install -e '.[dev,gui]'

# Python suite (menu app tests need a display)
venv/bin/python -m pytest tests -q --ignore=tests/test_menu_app.py \
  --deselect "tests/test_log_parser.py::test_find_log_path_error_handling"

# Frontend: tests, types, lint, build (dashboard serves ui/dist — rebuild after UI changes)
(cd ui && npm ci && npx vitest run && npx tsc -b && npm run lint && npm run build)

# UI development with hot reload (API + Vite side by side)
venv/bin/python -m mtga_tracker.dashboard
cd ui && npm run dev
```

Layout: `src/mtga_tracker/` (tracker mixins, analytics store, dashboard
server), `ui/` (React/TypeScript dashboard), `tests/`, `packaging/` + `scripts/`
(PyInstaller builds), `docs/`. Working on it with an AI agent? Start with
[AGENTS.md](AGENTS.md) — it's kept current on purpose, and it's the only place agent
guidance lives.

## Documentation

- [QUICKSTART.md](QUICKSTART.md) — install and first run
- [Dashboard development](ui/README.md) — local server, frontend tests and production assets
- [Performance review](docs/PERFORMANCE.md) — SQLite and page-load measurements, tradeoffs and regression checks
- [Release guide](docs/RELEASING.md) — builds, validation, and GitHub Releases
- [Overlay guide](overlay/README.md) — behavior, development, and packaging
- [Log-format reference](docs/MTGA_LOG_FORMAT.md) — Arena events and parser behavior
- [Card database discovery](docs/MTGA_INSTALL_DISCOVERY.md) — resolution and troubleshooting
- [Replay data contract](docs/REPLAY_FORMAT.md) — capture, stream and playback fields
- [Buy on Paper guide](docs/BUY_ON_PAPER.md) — price sources, store links and the off switch
- [Deck names guide](docs/DECK_NAMES.md) — opponent deck names, the Matchups section and the daily file
- [Sideboard guide reference](docs/SIDEBOARD_GUIDE.md) — sideboard plans, the Bo3 evidence and the overlay's between-games plan
- [AI Coach guide](docs/AI_COACH.md) — the AI reviews and the deck report: what is sent, cost, checks and settings
- [Review guide](docs/REVIEW.md) — the Review page: what it shows, what counts as reviewed, the reasons and where they are stored
- [CHANGELOG.md](CHANGELOG.md) — what changed in each release

## License

Copyright (C) 2026 Travis Patton

Licensed under the GNU Affero General Public License v3.0 or later
(AGPL-3.0-or-later) — see [LICENSE](LICENSE). You may use, modify, and
redistribute this software, but any distributed or network-hosted derivative
must also publish its source under the same license. For commercial licensing
outside these terms, contact the author.

The PDF report embeds the Inter font and a subset of the Mana symbol font, both
under the SIL Open Font License 1.1 (licence texts in
[`ui/src/share/pdf/fonts/`](ui/src/share/pdf/fonts/)), and is drawn with
[react-pdf](https://github.com/diegomura/react-pdf) (MIT).

*Tapps Tracker is unofficial Fan Content. Not approved/endorsed by Wizards of
the Coast. Magic: The Gathering and its logos are trademarks of Wizards of the
Coast LLC.*
