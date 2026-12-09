# Changelog

## Unreleased

**Your opponent's deck gets a real name, for free, and a Matchups section shows your record against each one, with each of your decks. An AI Coach can look at a game, read your last losses with a deck together or suggest a sideboard plan, with your own key or a model on your computer. A Review page sorts your losses and wins by what decided them, any game can be shared as a post, a video or a PDF, and games and decks can be deleted.**

### Opponent deck names

- **A name for the deck you are facing, with no AI key.** Where the tracker used to say "Mono-Green", it now says "Mono-Green Landfall". It compares the cards your opponent shows with the current meta decks of each Arena constructed format (Standard, Alchemy, Explorer, Historic and Timeless), then with archetype rules, then with what the deck's cards are ("Azorius Control"). With fewer than three cards that are not lands, the deck keeps its color name.
- **Everywhere the opponent's deck is shown:** Game Detail (with a line saying where the name came from, and the Deck AI name too when it differs), the Live Scoreboard, the overlay's opponent panel, the Stream Kit opponent widget and replays. In Brawl the commander stays the name and the deck type sits beside it ("Commander · Mono-Red Aggro").
- **One name per match, kept.** A Best-of-3 gets one name from all its games, and a name is never swapped for a vaguer one later. Games you recorded before this version are named in the background after launch.
- **Deck AI names still count.** A name from the meta decks or the rules comes first; your Deck AI name comes next, before a name made from the deck's colors and card types.
- **Every name is colors plus a type**, such as "Mono-Red Aggro", "Azorius Flash" or "Orzhov Lifegain". A deck type that comes without colors, such as "Lifegain", gets the colors of the cards your opponent showed in front of it.
- **One name for one kind of deck.** "Lifedrain" decks are Lifegain decks, so "Orzhov Lifedrain" now reads "Orzhov Lifegain" everywhere, including games already named, and Lifedrain is no longer offered as a deck type.
- **Deck AI picks from the format's deck types.** It is asked for a color word and one of the types the format's meta decks go by (or Aggro, Midrange, Control, Ramp, Combo or Tempo), so its names line up with the others instead of inventing a new one for each game. Still one request per game; names it already gave are not changed.

### Fix a name

- **Change one match's name.** On a game page, the Opponent Deck box has a **Change** button for constructed games. Pick the colors, type the deck type (up to 30 characters; suggestions come from the format's decks and the types you have used before) and see the name it will read before you save. It names every game of that match, shows as **Named by you**, comes before every other name and is never replaced. **Use the automatic name again** undoes it.
- **Rename a name everywhere.** On an opponent deck's page, **Rename** changes that name in every game that carries it and in the games to come, except games you named yourself. The dialog tells you how many games it changes. It is a rule, not a rewrite: those games show **Renamed from** the old name, **Settings → Deck naming** lists your renames, and removing one brings the old names back. Names that differ only in capital letters are one name.
- Your names and renames stay on your computer. Backups carry the renames (a merge keeps yours when both have one), and Reset tracker data clears them.

### Matchups

- **One Matchups section on the Overview**, right after Decks, with one entry in the sidebar. It takes the place of the Opponents section further down the page. On top, **Most faced**, **Best matchup** and **Toughest matchup** tiles (Best and Toughest need 8 decided games). Below them, three views, and the section remembers which one you picked.
- **Decks:** a row for each opponent deck, with its colors, where its name came from (**Meta list**, **Archetype**, **Deck type**, **Deck AI**, **Yours** or **Renamed**) and a bar for how often you face it. The columns are all your decks together, then your seven most played decks. Each cell shows your win rate over your record, on a green or red tint that gets stronger as the games add up; under five decided games the rate is in brackets. Every column sorts, and you can search by opponent deck. Opponents with only a color name count as **Not named**, at the bottom. Brawl and limited games are left out.
- **Decks of one archetype share a row.** "Mono-White Lifegain" and "Orzhov Lifegain" are both **Lifegain**, while Aggro, Midrange, Control, Ramp, Combo and Tempo keep their colors ("Azorius Control" stays apart from "Dimir Control"). **Group: Archetype | Exact name** beside the search box shows every name on its own row instead, and the choice is remembered. A group's page shows all of its games, with the **Names in this group** and how many games each has. The deck page's Matchups section groups the same way.
- **Colors:** the same grid by opponent color combination, so you can see which of your decks handles which colors. A color still opens All Games for those colors.
- **People:** your 50 most-faced opponents, 15 to a page, and the link to All Opponents for the rest.
- **Each opponent deck has its own page.** Click one (its name, a cell or a tile) to see your record against it, with on the play and on the draw beside it at the top, over the art of the card it played against you most, then in **Ranked** and **Casual** queues (the word Deck Manager uses), and, when you played Best-of-3, in **Best-of-1** and **Best-of-3**, the Best-of-3 card showing your match record and **Game 1**, **Game 2** and **Game 3** (before and after sideboarding), each colored by how it went, your decks against it, the cards that deck played against you in the most games (once you have faced it three times) and your last 30 games against it across the page, with the same columns as Recent Games and sortable by any of them, each opening its game; an archetype's page also names each game's opponent deck. On a game's page, the opponent's deck name links to its page. The page has its own address with the deck and your filters in it, so you can open it in a new tab or keep a link to it, and the browser's Back button returns to the Matchups section as you left it: the same view, grouping, sort, page and search.
- **Deck pages get a Matchups section** that looks like the Overview's, in place of Vs Opponent Colors: the same tiles and **Decks** / **Colors** views for that deck alone, plus **Commanders** for a deck that has faced commanders. Decks shows the deck's record against each opponent deck, with **Bo3 game 1** and **Bo3 games 2–3** columns when Best-of-3 matches are in view, each deck opening its page with that deck as the filter; Colors keeps the **Best Against** and **Worst Against** cards. The page remembers which view you picked, opens on one that has games, and Back from a deck's page returns to the section as you left it.

### Sideboard guide

- **Plan your sideboarding against each deck.** An opponent deck's page now has two tabs, **Overview** and **Sideboard guide**. Pick one of your decks and write your plan against that deck: the cards you bring in and take out, with steppers and pickers from your newest decklist's sideboard and main deck, and a note for play/draw differences. One plan covers every deck of the archetype.
- **What you actually did, beside it.** Your Best-of-3 record in finished matches, game 1 against games 2–3, on the play and on the draw, and **What you boarded**: each card you swapped between game 1 and a later game of the same match, how often and your record in those games. Each plan line says how often you made that swap. **Start from your last match** fills a plan with that match's swaps.
- **Your decklist can change.** The plan stays; a line that no longer fits your newest list is marked, and a line under the plan says when the list changed after you saved it.
- **In the overlay between games.** Between the games of a Best-of-3, the deck panel shows your plan in place of the library, with the games so far and who chooses play. With no plan it shows what you boarded last time against that deck. The Stream Kit overlay widget shows the same.
- Plans stay on your computer. Backups carry them, a merge keeps yours when both have one, and Reset tracker data keeps them.
- **A conceded match counts.** Conceding one game of a Best-of-3 does not end the match, but conceding or leaving the match does, and Arena says who won. The tracker now saves that result with the match, even when the opponent leaves while you sideboard, and the overlay's plan comes off at once. Best-of-3 matches recorded before this, which often stopped at 1–0 when someone left, count for the side that was ahead once they are certainly over; a match that stopped at 1–1 stays unknown. Your record against an opponent, your match record, your record against each friend on the Challenges page and the Best-of-3 rows of Recent Games and an opponent's page use Arena's result when there is one. A match that ended early shows its game score with a note, such as "Game score: 1–0. Match lost: it ended early."

### AI Coach

An AI Coach can look at a game, read your last losses with a deck together and suggest a sideboard plan against a deck, with your own key or a model on your computer. Nothing is sent until you click, never your name or your opponent's, and the cost is shown first.

- **The AI Coach on any finished game.** Game Detail's notes section is now **AI Coach & Notes**, with a **Coaching** entry in the sidebar: one column with the **AI Coach** first and **Your take** under it (what decided it, your note, tags and bookmarks), just above the Timeline. Your note is the only box to write in: write what you think happened or what you want to know, click **Ask the AI Coach**, and the note is saved and goes as your question (a note over 600 characters goes as your note, with no question, and is never sent twice). Your AI provider reads the game's record: the decklists, hands and draws, the turn-by-turn log with life totals, draw quality, the cards your opponent showed, the rules text of the cards in the game from Arena's own card database, and your note.
- **Notes save on their own.** There is no Save Notes button: the note and tags save when you leave the box, before the AI Coach is asked, and when you leave the page, with a quiet **Saved** beside them. A game's bookmarks fold into one **Bookmarks (8)** line that opens their list, and coming back from a bookmark's replay opens it.
- **The cost before you click.** Under each AI button a line says about what the request costs ("About 0.1¢, at most 0.3¢"), how many tokens it sends and to which provider and model, or "Free, runs on this computer" for a local model. **What is sent** shows the exact text. For a small local model, a long request is cut down to fit (a game's middle turns one line each) and the page says so first; one that still does not fit says it is too long for the model.
- **Never your name or your opponent's.** The record names the players "You" and "Opponent". Your notes, tags, question and deck names have the players' names taken out before anything is sent, and if a name is still there nothing is sent at all.
- **Key moments.** A game's answer opens with the short version and how confident it is, the answer to what you wrote (with your hands as cards when you wrote about the opener) and the takeaways, each with **Add to my note**, which puts it on a line of its own at the end of your note. **Show the full answer** opens the rest, and the page remembers whether you keep it open: a life-by-turn chart with numbered pins and one card per turning point (the turn, the key card, a tag (good, mistake, unclear, unlucky), the game's own log lines for that turn, and the opinion), what the record could not show, and earlier answers. **Show in timeline** scrolls the Timeline to that turn and highlights it; **Replay turn N** opens the replay there. **Written** shows the moments as prose, with every turn linked, and the page remembers which view you like. **Ask again** and its cost stay in view.
- **Saved with the game.** Each answer is kept with its date, its model and what it cost ("cost about 0.1¢ (OpenAI counted 3,512 tokens in, 1,684 out)"); earlier ones stay under **Earlier**. A reply that is not in the asked shape is kept as written, marked **Plain text**, with its turn numbers linked. An answer that names a turn outside the game or a card that was not in it loses that point. A failed request says why ("OpenAI did not accept the API key (401)") and saves nothing; **Cancel** stops a request on its way. Only one request runs at a time, and you can leave the page while it does.
- **What keeps going wrong with a deck.** A deck's page has an **AI Coach on your losses** section after Matchups. Pick your **last 5, 10 or 20 losses** with it, against every opponent or one opponent deck, and click **Ask the AI Coach**: your AI provider reads a short summary of each loss together (the opponent's deck and colors, play or draw, mulligans, how it ended, life every few turns, lands seen against what the deck should draw, your spells by the turn you cast them, their key cards, and your note and tags) and looks for what repeats. It needs at least three losses; with fewer the section stays away. An opponent deck's Overview tab has the same section for your deck in the page's filters, against that deck only ("AI Coach on your losses to Lifegain").
- **The losses answer:** a strip of your losses lettered A, B, C… (each opens its game), the short version, the patterns it found, each tagged play, deck, matchup or luck with the games that show it (point at one and its losses light up), a luck card with a chart of lands seen against expected in each game, and next steps. A pattern that names a game it was not sent loses that letter, and the answer says so. It is saved with the deck, with its cost; **Look again** asks once more with the number of losses you pick.
- **Ask for a sideboard plan against a deck.** On an opponent deck's **Sideboard guide** tab, **✦ Suggest a plan** (or **✦ Suggest changes** once you have a plan) asks your AI provider which cards to bring in and take out. It reads your deck's newest list and sideboard, your Best-of-3 record against that deck before and after sideboarding, what you boarded before and how those games went, the cards that deck has shown against you, your plan if you have one, and the rules text of the cards from Arena's own card database.
- **The suggestion sits beside your evidence**: the cards in and out, each with its art, cost and reason, how many cards your deck has after the swaps, how it differs from what you boarded last time, what to watch for, and how much it rests on ("Low confidence: 1 match with this deck, 3 games against them, 28 cards of theirs seen"), worked out from your games, not by the model. It is checked against your list: a card brought in must be in your sideboard and a card taken out in your main deck, never more copies than you have. Anything else is left out, and the card says what was. A plan that brings in more than it takes out is shown that way, not fixed.
- **Yours only when you say so.** **Use as my plan** saves it as your plan, which the overlay shows between games, with the note "Suggested by AI" and its date; **Edit first** opens it in the editor; **Ask again** asks once more. A suggestion is never saved as your plan by itself. When your list changes after a suggestion, the card says so. Suggestions are saved with the deck and the opponent deck.
- **A game's AI Coach answer in its PDF.** When a game has a saved AI Coach answer, Share → PDF offers an **AI Coach** switch, on every time the dialog opens: the report then gives the newest answer a page of its own after page 1, marked as an AI opinion from the game log with its model and date. It has the short version with how confident the answer was, what you wrote and its answer, each key moment with its turn, whose turn it was, a colored tag (good, mistake, unclear, unlucky) and what to try, the takeaways, and what it could not see. A plain-text answer prints as written. Your name is taken out of it, and your opponent's too while Hide opponent's name is on. Turn the switch off, or with AI or Game review off, and the report is exactly as before; nothing is sent to an AI provider for it.
- **Saved answers stay on your computer.** Backups carry them (a merge adds the ones you do not have), and Reset tracker data deletes them; the usage log keeps what they cost. Turning a feature off hides its answers without deleting them. An automatic update waits while an answer is being written.

### Settings → AI

- **One switch for all AI.** Settings has a new **AI** group. Its first card, **AI in Tapps Tracker**, turns every AI feature off at once: no AI button or section anywhere, no automatic deck naming, and nothing is sent to any AI provider, not even a request for the model list. Your key, provider, settings and saved answers are kept, and Deck AI's own switch comes back as you left it. AI is on unless you turn it off, so nothing changes for anyone who never opens Settings; a provider still has to be set up before anything is sent.
- **The AI provider has its own card.** The provider, key, model and local server address moved out of the Deck AI card into **AI provider**, which every AI feature uses. Beside it, **Deck AI**, **Game review**, **Sideboard plan** and **Losses review** each have a card with their own switch (off, that feature's section or button is gone from every page); the three review cards also count your saved answers and can delete them. For a model on your computer, the provider card adds **Local model context** and **Wait for a local model**.
- **A model on your own computer.** **AI provider** offers **Ollama (local)** and **LM Studio (local)** besides the hosted providers: no API key, no bill, and nothing leaves your machine. Picking one first shows what to expect (it must be running with a model downloaded, small models give rougher answers, and a computer without a graphics card or Apple silicon can take 30 seconds or more for a deck name). **Load models** lists the models you have downloaded and picks the first; the **Server address** can point at another computer on your network.
- **What each model costs.** The provider card lists your models with their price per million tokens (in and out) and about what a typical game review would cost ("about 0.1¢, at most 0.3¢" for a model that also thinks before answering), measured from your own reviews once a model has five. Prices are looked up from public lists (models.dev, and LiteLLM's list when a model is missing there), only for the models you use, when you open Settings, pick a model, or at most once a day, and only while AI is on with a hosted provider. Until a provider's key is saved, nothing is downloaded unless you pick a model in the form yourself. A model with no price found shows its size in tokens and a link to the provider's prices. A model on your computer is free. The table lists the model in use first, then the others from the cheapest typical review up.
- **A monthly total.** The AI card shows about what this month's requests cost and how many there were ("15 requests: 15 deck names"); **See requests** lists them with their tokens and cost, and links to your provider's own usage page to check the real bill. Every AI request is logged, Deck AI's automatic ones included, with the provider's own token counts. The log stays on your computer: Reset tracker data keeps it, and merging a backup does not add its requests.
- **How to get an API key.** Settings → AI's provider card has a **How to get a key** button beside the Provider list. It opens a dialog with a tab for each provider (OpenAI, Anthropic, Google and xAI), on the one you picked: the steps to a key, each with a link, and how the key is paid for. An API key has its own bill, apart from a ChatGPT, Claude, Gemini or Grok subscription; each tab says which plans come with free monthly API credit and where to claim it, which plans include none, and whether a new key works before you add money. The Provider list now marks each provider whose key is saved, since every provider keeps its own key and model and you can switch between them, and a rule separates the hosted providers from the models on your computer.
- **Restore defaults leaves the AI switch alone**: turning AI off is your choice, like your key. It turns Game review, Sideboard plan and Losses review back on and puts the local model settings back to 4,096 tokens and 10 minutes.

### Review your losses and wins

- **A Review page for your losses.** Review, a tile at the bottom of the sidebar above Replay, lists your losses of the last 7, 30 or 90 days or all time (any deck and format), one card each with what the tracker knows: play or draw, how and when it ended, final life, lands seen against expected, a mulligan, a land verdict, a loss after two in a row. One click on a reason files it (Misplay, Missed lethal, Bad keep, Mana screw, Flood, Bad matchup, Unlucky, Tilted, Sideboarding in Best-of-3, or your own words); the tracker marks the reason its land count points at but never picks it for you. Add a note in place, or mark a loss Nothing to learn; quick concessions fold into one row you can clear at once. A strip shows every loss of the period, reviewed or not.
- **Game details, to remember the game.** Each card's **Game details** opens a recap over the page, so your list and place in it stay: the kept hand as cards, life by turn, the game's timeline as the game page shows it, their cards you saw and your note, then the same reason chips. **Previous loss** and **Next loss** beside its title, with "Loss 3 of 58" (or the arrow keys), step to the other losses of the list you are on. **Open game page** and **Watch replay** open in a new tab. No player's name is shown, only the decks.
- **The AI Coach in Game details.** A game's saved AI Coach answer shows at the top of Game details, as on the game page: the short version, the answer to what you wrote, the takeaways with **Add to my note**, and the full answer with its key moments. With no answer yet, **Ask the AI Coach** is there with its cost first, and reads the card's note.
- **Share and Watch replay on each card.** **Share** opens the game's Share dialog over the page (also from Game details), and **Watch replay** is the site's usual replay button, opening in a new tab.
- **What repeats.** Beside the list, what you said (each reason's losses, against the period before and by week) sits next to what the tracker saw on its own: losses after two in a row, concessions by turn 6, after a mulligan, mana screw, flood, the deck you lost to most and your loss rate on the play and on the draw. Pick a row to see its losses. Before you pick any reason, the message, your notes without a reason and your older free-text tags (grouped, so one click turns them into a reason) each sit in their own block.
- **Review your wins too.** A **Losses | Wins** switch at the top, in red and green, turns the page to your wins. Wins are never a backlog: the page opens on **Worth a look**, the wins the tracker picks out (won at 5 life or less, after a mulligan, against the deck you lost to most), each saying why on its card, and **All wins** has every one. Wins have their own reasons (Played well, Great win, Good matchup, Got lucky, Opponent misplayed, Opponent mana trouble, Sideboarding in Best-of-3), and your own reasons can be offered on losses, wins or both. What repeats shows the deck you beat most, opponents who conceded by turn 6, wins after a mulligan, wins at 5 life or less and your win rate on the play and on the draw. Game details, Share and Watch replay work on wins as on losses.
- **Reasons on the game page.** A loss's (or a win's) Your take has the same reason chips and Nothing to learn. Picked reasons appear with a game's tags in the deck report and in what the AI Coach reads. Backups carry them; Reset tracker data deletes the reasons on games and keeps your own list.
- **Nothing to learn stands apart.** The button is red on the game page, the Review cards and Game details, and fills in with a check once you have marked the game, so it never reads as one more reason.
- **Bookmark the moments that decided a game.** In a replay, **Bookmark** beside the playback buttons, or the **B** key, marks the moment on screen at once and pauses; type a short note (up to 200 characters) and press Enter, or Esc to keep it without one. Each bookmark is a gold pin on the bar under the table: point at it for its turn, time and note, click it to jump there. Previous and next buttons step between them, and the count beside them opens the list, where you jump, change a note or remove one (with Undo for a few seconds). Any game with a replay can be bookmarked, wins and losses alike.
- **Your bookmarks on the game page and the Review page.** The game page's **Bookmarks (N)** line opens a game's bookmarks with their turn, time and note, each with **Open in replay** at that moment and Remove. A Review card says how many bookmarks its game has, and Game details lists them above the timeline, opening the replay in a new tab. A loss or win with a bookmark counts as reviewed, as one with a note does.
- Bookmarks stay on your computer. Backups carry them (a merge adds the backup's bookmarks to the same games), and Reset tracker data deletes them with the games.
- **Review by opponent colors.** The Review page has an **Opp** color picker beside Deck and Format: pick Mono-Red to go through only your losses (or wins) against red decks. The count and What repeats above still cover everything in view.

### Share a game

- **A Share button on every game page**, beside Watch replay. It opens **Share this game**, with three tabs: **X**, **YouTube** and **PDF**. Nothing is posted or uploaded for you: the buttons open X's post composer and YouTube's upload page in a new tab with the text ready, and you finish there.
- **Hide opponent's name**, on every time the dialog opens, keeps their Arena name out of the post, the YouTube text, the PDF and the video: out of your note ("my opponent") and out of their deck's name. Your own Arena name is never added to anything; it is taken out of your note and left in your own deck's name.
- **X:** up to three suggested posts written from the game (your note first when it has one, cut short to fit; a close win, a comeback, a long game, a recap), an editable box with X's character count (any link counts 23), the **@tappstracker** line and **#MTGArena** as switches it remembers, **Copy text** and **Open X**. It shows how long the game's video is at 1×, 2× and 4× against X's 2:20 limit, suggests a speed that fits, and adds a **Full game:** line when you paste a YouTube link.
- **YouTube:** a title and description for the upload, each with a counter and **Copy**, and **Open YouTube**.
- **PDF:** a report of the game, light or dark, downloaded as a file: the result and both decks, the opening hand with card images, life by turn, the game's numbers and draw status and your notes, then every turn of the game. Card images come from Scryfall; without them the report still works, with named placeholders.
- **A whole Best-of-3 in one PDF.** For a game of a Best-of-3 with two or more games recorded, the PDF tab offers **This game** or **Whole match** (This game every time the dialog opens). Whole match makes one file, named like the game's with **-match** at the end: a first page with the match's score and both decks and a card for each game (won or lost, on the play or the draw, turns, how it ended, final life and what you sideboarded), then each game's own report in order, with the AI Coach answer saved for each game while that switch is on. Page numbers run through the whole file, and a game that cannot be read is listed on the first page without pages of its own.
- **Export video** in the dialog opens the game's replay in a new tab with the video export already open at the right speed. The replay's video export gains a **Hide opponent's name** box (ticked when it comes from Share), which writes "Opponent" wherever their name would appear in the video.
- **Exported videos are named after both decks and the date** ("gearwright-artifacts-vs-temur-battlecrier-2026-10-27.mp4") instead of the opponent's name, the PDF the same way, and the video's ending card now ends with a small **Tapps Tracker · tappstracker.com** line.

### Share a deck

- **A Share button on every deck page**, first in the row at the top right, where the Deck Report button was: Share, then Copy Arena Deck (now in Deck Manager's orange, so gold means Share on both the game and the deck page), then Buy on Paper. It opens **Share this deck**, with two tabs: **X** and **PDF**. Nothing is posted for you: Open X opens X's post composer in a new tab with the text ready.
- **X:** up to three suggested posts written from the deck page's own figures, so they never disagree with it: your record with the deck (with the format when the games are all one, and the period when the page has one), your best and toughest matchup, and your win rate on the play and on the draw. A win rate is only given over five or more decided games, and a deck with fewer than three just gets "I've been playing …". The same text box, character count, **@tappstracker** line, **#MTGArena** switch, **Copy text** and **Open X** as Share a game.
- **The deck, as a picture.** X cannot take a picture from a link, so the dialog makes one: a 1600×900 picture of the deck (the size X shows whole) with its name, colors, format, record and win rate at the top, the main deck in stacks by card type like Your Deck on the game page and the sideboard beside it. A 100-card Brawl deck becomes a list instead: the commander whole, then every card by type with its count, name and cost. **Copy picture** puts it on the clipboard to paste into your post (where the browser allows it), **Save picture** downloads it ("gearwright-artifacts-x-deck-2026-11-23.png"), and **Copy deck list** copies the same Arena list as Copy Arena Deck. A card whose image cannot be loaded is drawn as its name and cost, so the picture is a complete list offline.
- **PDF:** the Deck Report, with all its choices in the tab (which games, what to include, Hide opponents' names, Light or Dark) and **Download PDF** at the foot. It is the report the deck page's own button used to make, for the deck you are on. The Deck Report button stays on All Decks and All Games.

### Deck Report and Games Report

- **A Deck Report: a PDF of a deck's results to share with a friend or someone helping you improve.** An orange **Deck Report** button right above the table on All Decks and All Games (and the PDF tab of a deck page's **Share**) opens a dialog: pick a deck or all decks (the picker opens on a search box, like the one on All Decks and All Games), which games, what to include, and Dark or Light, then **Download PDF**. It needs no AI and is made on your computer.
- **Which games:** **By period** (7, 30 or 90 days, All, or From–To; it starts on the last 30 days unless the page is on another period, and on All when the deck has no games in those 30 days) or **Newest games**: your newest 10, 25, 50 or 100 games of all time with the deck, whatever their result. Every figure in the report is over those games, and the dialog, the PDF and the file name say so ("Newest 25 games", "…-report-newest-25-2026-12-01.pdf").
- **Deck Report, page 1:** your record, ranked, on the play and on the draw, flood and screw games, and game length; **What stands out**, up to three lines worked out from your games (a play/draw gap, your best and toughest matchup, what mana did to your losses); your most-faced decks with a win bar each; a draw-quality paragraph; your losses with notes; and the ten newest losses. **Then every loss**, newest first (or only those with notes), with its date, opponent deck, play or draw, mulligans, turns, how it ended, both life totals, lands seen against expected, its draws and your note and tags under it. The Draws column gives one word a game, as the dashboard's Draw Status does: **Flood** in blue, **Screw** in amber, else **Land streak** in a softer blue, so red and green mean only a loss and a win. **Each loss's turn-by-turn table**, ticked from the start, adds a page per loss.
- **The deck list and Combat & Resources.** For one deck, a **Deck list** page follows page 1: the cards and lands counted, the copies of each type in small tiles, a mana curve, then every card under its type (the commander first in Brawl, lands last), cheapest first, with its cost, and the sideboard under its own heading. It is the list the deck page's Copy Arena Deck copies, so a 100-card Brawl deck takes three columns and a long list runs on to the next page with its type heading repeated. **Combat & Resources** follows, for one deck or all decks: the deck page's per-game averages for you and your opponent (attack, block, life, cards, scry, removal and the rest), with the deck page's note when the damage figures are the old count; it shares the deck list's page when there is room. Both are ticked every time the dialog opens.
- **Wins and losses, or one of them.** The dialog's Include section lists **Both**, your **Wins** or your **Losses** (Both every time it opens). Wins get the same pages as losses: page 1's newest ten and the ones with notes, then every win with its note and tags, and a turn-by-turn table each when ticked. Both puts them in one list, newest first, with a green W or a red L on each row. On the list of every game, the games of a best-of-three match sit together under one line with the whole match's result ("Match won 2–1", "Match lost · game score 1–0, ended early", "2 of 3 games listed" when only some are in the report), marked G1, G2 and G3; page 1, turn tables and AI Coach headings name the game too. A win's saved AI Coach answer comes with the wins; the losses review only with the losses.
- **Names in the deck report.** **Hide opponents' names** is on every time the dialog opens, and also takes their names out of your notes and tags; your own name is never in the report. The figures are the deck page's own, and the file is named after the deck and the period's last day ("gearwright-artifacts-x-report-2026-11-23.pdf").
- **AI Coach answers in the deck report.** While a review feature is on and saved answers exist, the dialog offers **Saved AI Coach answers**, ticked from the start: the saved game reviews of the period's losses and, for one deck, its newest losses review. Page 1 then shows the newest, and each one follows the losses in full, marked as an AI opinion from the game log (or from game summaries, for the losses review) with its model and date; the losses review comes first, with its patterns, next steps and the losses it read by letter. Opponents' names are taken out of them when the report hides names.
- **A Games Report: the games on All Games as a PDF.** An orange **Games Report** button beside Deck Report, right above the table, makes a PDF of your games with the page's filters (deck, format and opponent colors), needs no AI and is made on your computer. Choose the games one way or the other: **By period** (7, 30 or 90 days, All, or From–To; it starts on the page's period, else 30 days) or **Newest games** (your newest 10, 25, 50 or 100 games of all time). **Result** keeps **Both**, or only your **Wins** or **Losses**, so Newest 25 with Losses is your last 25 losses; the report says what it holds on every page that counts games.
- **Games Report, page 1:** a summary of the games in the report: games, record, win rate, on the play and on the draw, game length, a strip of your newest results, your record by deck, by format and against each opponent color combination with a win bar each, and how many games were normal, flood, mana screw or a land streak with your win rate in each. With Best-of-3 games in it, a line under the figures gives your match record, counting a match once ("Best-of-3 matches: 8–4 in 12"), over the matches whose every game is in the report. A wins-only or losses-only report leaves out the record, win rate and results strip (they would all read the same) and shows how many of those games were on the play, on the draw and after a mulligan, and each deck's, format's and color's share of them instead.
- **Then every game**, newest first, one row each: result, date and time, your deck, format, their colors, play or draw, mulligans, draws, lands seen, turns and game time. The games of a Best-of-3 match sit together under one line with the date, deck, format, their colors and the match's result ("Won 2–1", "Lost 0–2", or "Lost · game score 1–0, ended early" for a match left at the sideboard screen), each game under it marked G1, G2, G3 in playing order, and a match is never split across two pages. When the result or the newest count leaves some of a match's games out, the line still gives the whole match's result and says how many of its games are shown.
- **Names and the file's name.** **Hide opponents' names** is on every time it opens; shown, each game also lists the opponent's name. The report starts on Dark, and the file name says what is in it: the deck when the page has one, the period or newest count, wins or losses, and the newest game's day ("games-last-30-days-2026-12-06.pdf", "games-newest-25-losses-2026-12-06.pdf").

### Delete games and decks

- **Delete games on All Games.** **Edit** puts a box beside every game. Tick the games you want gone, then **Delete**: a confirmation lists each one and what goes with them (your notes, review reasons, replay bookmarks and AI Coach answers) before anything happens. A Best-of-3 goes whole, so its box is on the match's row. **Done** or Esc leaves edit mode.
- **All Games shows a Best-of-3 as one row**, as Recent Games does: open it for its games and the match score, with the match's own result (a match you left after winning game 1 reads as lost).
- **All Decks**, a new page just above All Games in the sidebar (and **View all decks** under the Overview's Decks table), lists every deck you have games with, like the Decks table, filtered the way All Games is: a deck picker you can type in, the period, and the format pills (Standard, Historic, Limited and so on), with sorting, **Edit** and **Deck Report** right above the table. Its **Edit** deletes a deck from the tracker: all of its games, its sideboard plans and its AI Coach answers. The deck stays in Arena and in Deck Manager, and playing it again starts a new record.
- **A backup comes first.** Every delete saves a backup of the tracker's database, and restoring it in Settings → Backup & restore brings everything back. Deleted games stay deleted when you merge a backup, and Database Health never rebuilds them.
- **Not while you play.** A game that is being played, a deck on screen and a Best-of-3 between games can't be deleted until they are over.

### Game Detail

- **Your Deck: the deck you played, as stacked cards.** A new section between Opening Hand and Drawn Cards shows the list the game was played with, counted by type on top ("60 cards · 24 Lands · 17 Creatures ..."), then a stack for each type, creatures first and lands last, cheapest first. A card with two card types sits with its main one: an artifact creature with the creatures, a Kindred Artifact with the artifacts (the deck's picture in Share and the Deck Report's deck list place them the same way). The cards lie on top of each other like a deck list on a table, each showing its name and cost, with the count beside it and the last card of each stack whole; a long stack continues in a second column. Hovering a card shows it full size and clicking opens its card page. A card whose picture is not there yet shows its name and cost on a strip. The sideboard follows under a line as a row of slightly smaller cards, each with its count and name; a Brawl deck starts with its commander. In game 2 or 3 of a Best-of-3 it is the deck after sideboarding, and a box on top lists the cards you brought in and took out as green and red pills, with the deck's size and lands and what they were before. The **Deck w/ Changes** table further down the page is gone: this section shows the same deck and the same changes.
- **Card pictures arrive at once.** A picture the tracker has no local address for was looked up at Scryfall one card at a time, half a second a card, on every visit: a game page's deck took about 17 seconds to fill in. A page now asks for all the pictures it is missing in one request, so the kept hand and the deck fill in about a second after the page opens, and the browser remembers each picture for a month, so later visits draw them straight away. Deck Manager tiles, commander art and the replay's cards come the same way, and hovering a card already seen shows it with no wait.
- **A quieter Watch replay button.** The full **Watch replay** button (the game page's top and bottom, the Review cards and Game details, and the Live Scoreboard's game-ended line) is now outlined in teal like the Share button beside it, in place of a solid teal block. An older game whose replay is rebuilt from its log has a dashed outline. The round replay icon in tables is unchanged.

### Damage counted correctly

- **Damage dealt is now damage to your opponent, counted once.** A combat hit was usually counted twice, damage to creatures and planeswalkers counted as damage dealt, and life you paid (a shock land, "pay 2 life") counted as damage you dealt yourself, so Damage dealt was often far more than the life your opponent lost. The tracker now counts damage only from Arena's own damage events.
- **New figures on Game Detail and the deck page:** **Damage to creatures & planeswalkers** and **Life paid** (life lost to your own cards without damage). Damage taken is the damage your opponent dealt you; drains ("each opponent loses 1 life") show in Life lost, not as damage.
- **Your recent games are recounted.** Games recorded since the replay update (October 2026) are counted again from what they stored, for you and your opponent. Life paid shows a dash on a recounted game where the tracker never stored which card caused a loss (shock lands it can still tell). Older games keep their numbers and say **Old count**, with the details when you point at it.
- **Decks are profiled on the new numbers.** A deck's damage averages and its Aggro / Midrange / Control profile use its newly counted games once it has five of them, or as many as its older ones, with cut-offs set for the new number so decks keep the profile they had; until then they use its older games, marked **Old count**. The two kinds are never averaged together, and pointing at an average tells you when it covers only some of the deck's games.
- The end-of-game console summary lists the new figures.

### Brawl

- **A tidier Brawl summary.** The row of eight boxes at the top of the Overview's Brawl section is now four cards of one height: your Brawl record with a win bar, **By queue** (your record in Brawl, Brawl (Ranked) and Standard Brawl, each on a line, shown once you have played more than one), **Best commander** and **Worst opponent commander** with their art. A long commander name no longer makes the boxes three lines tall. Best and worst now need five decided games, so one win with a new commander does not make it your best; until any commander has five, it shows the best of what you have. Hovering a commander's name, there and in the Your Commanders and Faced Commanders tables, shows the card, and clicking opens its card page.

### Replay list

- **Find a matchup to watch.** The Replay list has an **All / Wins / Losses** switch and a color filter for each side (**You** and **Opp**, listing the color combinations you have games with, each with its mana symbols), next to the search box, which now reads the opponent's name as well as your deck. The record of the games listed shows above the table.
- **Colors in their own columns.** Your deck's colors and the opponent's each have a column, the opponent's colors before their name.
- **The list remembers where you were.** Coming back from a replay returns you to the same filters, sorting and page.

### Color filters and Deck Manager

- **Filter by color everywhere.** The Overview's Decks table and All Decks have a color picker: pick Golgari or Mono-Red, each shown with its mana symbols and how many decks you have in it. All Games has one for your deck's colors and one for the opponent's, so you can list one matchup, and the Games Report follows them. Each color picker opens on a search box: type part of a name ("gol") or a color ("green" lists every combination with green), and Enter takes the first match. Deck Manager has one too, beside its sort menu, on Saved Locally, Arena and Trash; its search box is shorter, so the filters sit together on the left and **New collection** and **Add deck** stand apart on the right. Its search box and dropdowns share one orange highlight under the pointer and when clicked.
- **Ticking a deck in Deck Manager no longer draws a box around the checkbox.** The tick and the hover say enough; moving with the Tab key still shows where you are.
- **The option under the pointer is highlighted** in the deck and color dropdowns. In the dark theme it did not change at all.

### Settings

- **Settings cards fill their space.** Buy on Paper now says where each store's prices come from (Card Kingdom and Mana Pool from their own price lists, TCGplayer from Scryfall), and Deck Finder Creators says what to enter for each site and what Deck Finder shows for it. Cards side by side end level, with no blank foot.
- **A Deck naming card** under Features, on by default. The names come from one file the tracker downloads from GitHub (the MTGA-Tapps-DeckNames repository) at most once a day, and a copy ships with the app, so naming works offline and before the first download. Nothing about your games is sent. Switching it off stops the download; naming goes on with the file you have. Restore defaults switches it back on. The file is built from untapped.gg ladder data and MTGOFormatData's archetype rules (MIT). It sits beside Deck Finder Creators and lists how a deck gets its name: the steps in the order they are tried (Meta list, Archetype, Deck AI, Deck type, then the colors), each under the tag Matchups shows for it.

### Buy on Paper

- **Every store shows how old its prices are.** Under each store's name in the store list: "Updated today", "Updated yesterday" or the date, in amber once it is two days old, with the store's own date on hover. A list over a day old used to stay on screen while a newer one downloaded; the dialog now reads "updating…" and switches to the newer prices once they are in.
- **Truer Card Kingdom prices.** A printing counts as in stock only while Card Kingdom has near-mint copies, since the price shown is the near-mint price; a cheaper printing with only played copies left no longer sets the total.
- **Card Kingdom links use Tapps Tracker's partner code**, as the TCGplayer and Mana Pool links already did. One note at the foot of the dialog names every store, where it used to name only the selected one: "Tapps Tracker is an affiliate of Card Kingdom, Mana Pool and TCGplayer. Buying through any of them earns a small commission at no cost to you, which helps pay for Tapps Tracker's development."
- **Card Kingdom's deck builder link follows their format.** Cards are now separated the way Card Kingdom's builder requires (a Windows line break), with spaces written as `%20`, as in their partner instructions.
- **CoolStuffInc and StarCityGames are off the store list.** Neither could ever be chosen. StarCityGames comes back once it can be priced.

### Deck Finder

- **More creators to start with.** A new install's Deck Finder also lists ProAdvencher (Moxfield) and the YouTube channels MTGJace and PowderedCheeseAficionado. A creator list you have saved in Settings is yours and an update never changes it; if you never changed the list, the new creators appear.
- **YouTube videos that link a Moxfield deck.** A creator video with no decklist in its description but a link to a Moxfield deck (public or unlisted) now shows up, and opening it loads that deck's cards from Moxfield. A list written in the description still comes first. If the linked deck cannot be loaded, the video's Source link still opens it on YouTube.
- **Deck colors and mana costs.** An open deck shows its colors beside its name, its main deck under type headings (Creatures, Instants and so on, lands last, each by mana value) in as many columns as fit, and every card's mana cost, as Deck Manager's deck dialogs do. A card the site lists twice shows on one line. Both come from Arena's card database on your computer, so opening a deck asks no website for anything; without Arena's card database the list keeps the site's order.
- **Colors in the results list.** Each result shows its deck's colors beside its name: from its list when the site sends one, and for AetherHub and Moxfield creator decks from the colors the site gives with its results. Those can miss a light splash, so once you open a deck its row shows the colors of its actual list.

### Fixes

- **A set name with an underscore is no longer read as part of the card's name.** Some Deck Finder decks list a special printing as "4 Omniscience (MPS_AMONKHET) 34". Deck Finder and Deck Manager took the whole line as the name, so the card showed no cost, type or picture, and Add to Arena refused the deck. They now read the card as Omniscience. A deck you saved while it read that way is corrected the next time Tapps Tracker starts; the list as it was saved is kept as an earlier revision.
- **"Could not load the PDF maker" after an update.** A dashboard page left open while Tapps Tracker updated could no longer make a PDF, open a replay or open Share until it was reloaded by hand. The page now picks up the new version by itself the next time you move to another page, and if you click Download first it says the app was updated and to reload.
- **Recent Games, All Games and the Decks tables fit a laptop window.** On a window narrower than about 1650 pixels their last columns were cut off until you scrolled the table sideways. Their headers now go on two lines and the columns sit closer together when room is short, so each table fits a 1366-pixel window with the sidebar open. On a wide window nothing changes.
- **A simpler sidebar on Live Scoreboard, Review, Replay and Deck Finder.** Like Deck Manager, they list only **Back to dashboard**: the page's own tile is already lit, so its one extra link is gone.
- **The sidebar entry for the page you are on.** On All Decks, All Games and the other one-list pages, the page's own sidebar entry stays lit and a click on it goes to the top of the page. It used to jump down the page and replace the page's address, and clicking a section in the sidebar of a deck, game or card page no longer replaces that page's address either.
- **Deck art behind the page for new-set cards.** The picture behind a deck's page, the Best Deck bar and a matchup's header stayed empty when the deck's face card was from a set Scryfall had not yet matched to Arena. They now fall back to finding the card by name, as the small deck art already did.
- **Mana cost numbers in the dashboard's own typeface.** The generic number in a mana cost (the 2 in {2}{G}{G}) was drawn in the symbol font, a different face from every other number on the page. It now sits on the same grey disc in the dashboard's typeface, on the deck page, the game page and everywhere else a cost is shown.
- **Deck AI and the AI Coach with Gemini's thinking models.** A Gemini model that thinks before it answers (most of them, the lite ones aside) could spend its whole reply allowance thinking and send back nothing: the opponent's deck then showed only its colors, and the thinking was still billed. Such a model is now asked to think briefly, an answer that was cut before any text is asked for once more with more room, and Gemini gets 30 seconds instead of 15. Your Gemini key now travels in a request header, not in the address. And when a provider answers that it is overloaded (HTTP 503, nothing billed), Deck AI waits two seconds and asks once more instead of giving up. (#65)
- **A shorter version for builds between releases.** A copy run from source printed a version like v0.7.9.dev260+g30d3b820b.d20261205; the sidebar, Settings and the Updates card now show v0.7.9.dev260, with the whole version in the sidebar's tooltip and the commit under Settings' Tracker version.
- **A deck renamed in Arena stays one deck.** Arena keeps a deck's id when you rename it, but the games you played before the rename kept the old name, so the deck showed up twice on every page. Now the earlier games take the deck's newest name as soon as you play a game with it, and games already recorded are brought together once in the background after launch. Your sideboard plans and saved AI Coach answers for that deck move with the name. To rename a deck, rename it in Arena and play a game. When you have turned an Arena deck into a different deck (most of the list changed along with the name), both names stay apart.
- **Your opening hand shows in the replay after a mulligan.** In a game where you mulliganed, the replay showed your kept hand face down, one card short, as if it were your opponent's. The kept cards now show face up from turn 1, and the card you put on the bottom goes to your library. Games already recorded are fixed too: the replay is built when you open it.
- Traditional Draft and Traditional Sealed matches are recorded as best-of-three. They were labelled best-of-one.
- **Sideboarding no longer changes your deck.** On a deck's page, the cards you swap in for games 2 and 3 of a Best-of-3 no longer make a new deck version, show as your current list or count as cut cards. The deck's list, Copy Arena Deck, colors and land ratio come from the main deck you registered, and games 2 and 3 count in that version's record. The swaps stay under Sideboarding (Bo3).
- **A card your opponent steals stays yours.** When your opponent cast one of your cards (exiled from your library, then cast by them) it counted as one of theirs: their colors could show a color they were not playing, and their deck name and the Deck AI guess were read from your card. A card now counts only for the player who owns it, in both directions: one of theirs you cast is not added to your deck's cards, and when you cast one of theirs from exile that the game had not shown before (exiled face down), it counts as a card their deck showed. Taking control of a creature for a turn never counted, and still does not. The game log still shows who cast what. Games recorded before this version keep their cards as they were.
- **Collection export no longer writes another of Arena's card tables as your collection.** A scan could find a table of hundreds of cards at 3 copies each, tokens such as Treasure among them, and export it in place of a smaller real collection. Arena never keeps tokens in your collection, so a list that holds them is now skipped, and tokens never reach an export file.
- **The portable Windows download says so in its name.** The zip you extract and run without installing is now `MTGA-Tracker-<version>-windows-portable.zip` (it was `-windows.zip`). The app inside is unchanged: still `MTGA Tracker.exe`, and a portable copy still shows new versions with a download link.
- **Stream Kit: Copy link and Preview sit at the bottom of every widget card.** Each widget's link and buttons now line up with the card beside it instead of following that widget's options.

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
