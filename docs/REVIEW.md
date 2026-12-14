# Review page

Your losses, one at a time, and what keeps coming back; and your wins, the
ones worth a second look first. Open it from **Review** at the bottom of the
sidebar (the violet tile above Replay), or at `#/review`. The page's sidebar
holds only **Back to dashboard**; the Review tile stays lit while you are on it.

## What the page shows

- **Losses | Wins.** A switch at the top, beside the filters, turns the page to
  your wins (Losses by default). Losses reads red and Wins green; the side you
  are on is filled. Everything below works the same on both sides
  unless this guide says otherwise; see **Wins** below.
- **Filters.** Deck and Format, as on the Overview, and a 7 days / 30 days /
  90 days / All time switch (30 days by default). Periods are whole calendar
  days, like every "last N days" in the dashboard. All four are in the
  address (`#/review?result=wins&deck=...&format=...&days=7|90|all`; `result`
  is left out for the losses), so a link opens the same view.
- **Your losses.** How many losses of the period are reviewed, one mark per
  loss from the oldest to the newest (gold: a reason, note, tags or bookmark; grey:
  Nothing to learn; outlined: to review; dashed: a quick concession), **Left to
  review** with the date of the oldest, and **Reviewed this week** (the last 7
  calendar days, whatever the period) with the date of your last review.
- **To review / Reviewed / All losses.** One card per loss, newest first (or
  oldest first): the opponent's deck and colours, your deck and the format,
  then what the tracker knows (play or draw, how and on which turn it ended,
  final life, lands seen against expected, a mulligan, Flood / Mana screw /
  Land streak as the game page says, and a loss that came after two losses in
  a row). Under it, **What decided it?** with the reason chips, Add a note,
  Your own reason, Nothing to learn, and three buttons: **Game details**,
  **Share** and **Watch replay**. A loss with a saved AI game review carries an
  **AI Coach** badge; Game details shows the answer.
  - **Game details** opens a recap of the game over the page, to help you
    remember it; the list, the tab and where you were stay as they were. Its
    header holds the title ("Loss to <their deck>") and, beside it, **Previous
    loss** / **Next loss** with "Loss 3 of 58", which step to the other losses of
    the list you are on (same tab, order and filter); the left and right arrow
    keys step too, except while typing. Below: your deck, the format and the
    date, the card's facts, the **AI Coach** (while Game review is on: the
    game's saved answer as the game page shows it, with Show the full answer,
    Add to my note and Ask again; or, with no answer yet and a provider set up,
    **Ask the AI Coach** with its cost first, which reads the card's note; see
    [AI Coach](AI_COACH.md)), the kept hand as cards (mulligans in words),
    **Their cards** (every card they cast, as pictures in the order they came
    with the turn under each and how often they cast it; their lands on one
    line; and **Revealed, not cast**: cards they discarded or milled, exiled
    from their hand or library, or were seen drawing, each saying how), life by
    turn, the **Timeline** (the game page's own: one block a turn under its
    header, each line with its time; its search and filters sit in one compact
    row; point at a card name to see the card; a line's time opens the replay
    there in a new tab) and your note. A game with no log keeps the rest and says so. At the
    foot: the same reason chips and Nothing to learn (a pick shows on the card
    behind it at once), **Open game page**, **Share** and **Watch replay**. It
    reads the game page's own data when it opens, and shows no player's name,
    only the decks: a name in a log line reads "Opponent" or "You".
  - **Share** opens the game's **Share this game** dialog over the page, the
    same one as on the game page.
  - **Watch replay** and **Open game page** open in a new tab, so this page
    stays where it was. Replay buttons are hidden under 900 px wide, like
    every replay button.
  - A click on a reason saves at once. On the To review tab the card stays
    until you change tabs, saying it moves to Reviewed, with **Undo**.
  - When a game's land count says Flood or Mana screw, that chip is ringed and
    says **tracker saw this**. It is never picked for you.
  - Quick concessions (a loss that ended by turn 1) fold into one row with
    **Mark as nothing to learn**. They still count in the losses.
  - Once every loss of the period is reviewed, the tab says you are caught up,
    with how many have a reason, how many notes you wrote, and where your
    Tilted and Unlucky losses meet what the tracker saw.
- **What repeats.** Two halves:
  - **You said**: each reason's losses in the period, the change against the
    same number of days before it, and a bar per week (the newest 12 weeks).
    Pick a row to list those losses on the Reviewed tab. **Manage reasons**
    hides or shows your own reasons. Before you pick any reason, this half
    shows three separate blocks: a short message, **A note without a reason**
    (your notes that have no reason yet, with the chips) and **Your older tags,
    grouped**, each with **Add as a reason**.
  - **The tracker saw**: the deck you lost to most (with a link to its matchup
    page), losses after two losses in a row in the same sitting, conceded by
    turn 6, after a mulligan, mana screw, flood and land streak, and your loss
    rate on the play and on the draw. A row at zero now and zero before is left
    out. Pick a row to list those losses on All losses. A Brawl loss counts
    under the opponent's commander (partners together) when the tracker saw
    it, so the deck you lost to most can be a commander.
- Under about 1080 px of page width What repeats moves above the list.

## Wins

Sometimes a win is worth a look too: a clutch turn that decided it. Wins are
never owed, so the wins side counts nothing as left to review.

- **Your wins.** "N of M wins reviewed", the same one-mark-per-game strip
  (not reviewed is outlined, a quick win dashed), and two tiles: **Worth a
  look** (how many the tracker flags) and **Reviewed this week**.
- **Worth a look / Reviewed / All wins.** The page opens on Worth a look when
  it has any, else on All wins. Worth a look is the wins you have not reviewed
  that the tracker flags, each flag a small pill on the card: **Won at N life**
  (5 or less), **After a mulligan**, and **Against your toughest matchup** (the
  deck you lost to most in the period, once it has 3 losses or more; in Brawl
  the commander you lost to most). A win
  your opponent left by turn 1 is a quick win: folded into one row with **Mark
  as nothing to learn**, and never flagged. With nothing flagged the tab says
  "No wins flagged in the last 30 days. All wins has every one."
- **Cards.** "Won with <your deck>", the same facts (without "After two losses
  in a row", a loss fact), the win reasons, Add a note, Your own reason,
  Nothing to learn, and Game details (headed "Win over <their deck>"), Share
  and Watch replay. Previous win and Next win ("Win 2 of 8") step through the wins of the list shown.
- **What repeats.** You said counts your win reasons the same way. The tracker
  saw: the deck you beat most (with its matchup page), opponents who conceded
  by turn 6, wins after a mulligan, wins at 5 life or less, and your win rate
  on the play and on the draw. The change against the period before is not
  coloured good or bad.

## What counts as reviewed

A loss (or a win) is reviewed when it has a reason, is marked **Nothing to
learn**, has a note or tags (from the game page or this page), or has a
bookmark in its replay (below). A bookmark marks it as a note does: the
strip's gold mark, "Reason, note, tags or bookmark".
 Picking a
reason takes Nothing to learn off; marking Nothing to learn leaves the reasons
alone. A draw takes no reason.

## Bookmarks

In a replay, **Bookmark** beside the playback buttons (or the **B** key)
bookmarks the moment on screen at once and pauses. A note field opens over the
bar: type a short note (at most 200 characters) and press Enter, or Esc to keep
the bookmark without one. B is ignored while you type in a field or while the
video export is open, and pressing it on a moment already bookmarked opens that
bookmark's note. Each bookmark is a gold pin hanging from the bar under the
table: point at it (or reach it with Tab) for its turn, time and note, and
click it to jump there. The previous and next buttons step between them; the
count beside them opens the list, where a row jumps to its moment, the pencil
changes the note and the cross removes it. Removing asks nothing and offers
**Undo** for a few seconds. A game holds at most 50. The exported video never
shows the pins or the button.

The game page's **AI Coach & Notes** (or **Notes & Tags** with the AI Coach
off) folds a game's bookmarks into one **Bookmarks (N)** line in Your take; it
opens their list with their turn, time and note, each with **Open in replay**
(it comes back to the section, with the list open) and **Remove**; a game with
a replay and none says "Bookmark moments while watching the replay." in its
place. On this page a card says how many bookmarks its game has (a gold
pill), and **Game details** lists them above the timeline, each opening the
replay at its moment in a new tab. Notes show as you wrote them, like your
game notes. Wins and losses alike. Like everything replay-related, the
bookmark controls and the Open in replay links are hidden below 900 px; the
lists still show.

A bookmark names its moment by the event row the replay built it from and how
many steps after that row's first event it is (the replay contract,
`docs/REPLAY_FORMAT.md`, Bookmarks). If the replay is rebuilt and the moment
is no longer there, the bookmark keeps its turn and note and opens the replay
at the start of that turn.

## The reasons

On a loss: Attacks and blocks, Bad keep, Bad matchup, Card and life management,
Flood, Mana management, Mana screw, Misclick, Misplay, Missed lethal, Play
sequencing, Reading the opponent, Rushing, Sideboarding (best-of-three games
only), Tilted, Unlucky, and Use of removal. On a win: Attacks and blocks, Card and
life management, Good matchup, Got lucky, Great win, Mana management, Opponent
mana trouble, Opponent misplayed, Play sequencing, Played well, Reading the
opponent, Sideboarding (best-of-three only), and Use of removal. The six that
name a part of the game rather than a mistake are on both lists; what you pick
on a win counts with your wins only. Each list is alphabetical, with your own
reasons after it, alphabetical too. A reason of your own that one of these now
names is offered once, as the built-in one; the games you gave it keep it. The tracker suggests nothing on a win: it cannot see your opponent's
draws.

**Your own reason** adds one in your words (1 to 30 characters, at most 50 of
them): as you type, the page offers a reason you already have, or one of your
older tags, before a new one. Two spellings that differ only in case, spaces or
punctuation are the same reason ("Mana-Screw" is Mana screw). A reason added on
a loss is offered on losses, one added on a win on wins; adding a loss reason
from a win (or the other way round) offers it on both. A hidden own reason
stays on its games and is still counted; adding it again shows it again.
Hiding a reason hides it on both sides.

Older free-text tags are never changed: **Add as a reason** gives the reason to
every loss holding one of the group's tags.

## Where it is stored

In the tracker's own database, on this computer: `game_reasons` (the reasons
picked on each game), `game_review_state` (Nothing to learn) and
`review_reasons` (your own reasons, each with the side it is offered on,
added by the database update in migration 47; until the tracker has opened the
database once, the wins offer their starter reasons only). A note saved here is the game's note, the
same one Game Detail shows; your tags stay as they were. The tables come with
the tracker's database update (migration 46): on a database the tracker has
not opened since, the page still shows your losses and the tracker's half, and
says to restart the tracker before reasons can be picked.

Bookmarks are in `replay_bookmarks` (migration 48), one row each: the game,
the moment, its turn and time, the note and when it was made. Without the table
(a database the tracker has not opened since) the replay shows no Bookmark
button and the pages list none.

Backups carry all four (a merge adds what you do not have; your own list and
its hidden marks win, and a reason that is a loss reason here and a win reason
in the backup is offered on both; a backup's bookmarks are added to the same
games, each found again among this database's event rows, and one already here
is not added twice). **Reset tracker data** deletes the reasons, the Nothing to
learn marks and the bookmarks with the games, and keeps your own reasons. Picked
reasons also appear beside a game's tags in the deck report and in what the
AI Coach reads. Nothing on this page is sent anywhere.
