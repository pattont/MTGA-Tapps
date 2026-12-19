# Review page

Your losses, one at a time, and what keeps coming back; and your wins, the
ones worth a second look first. Open it from **Review** at the bottom of the
sidebar (the violet tile above Replay), or at `#/review`. The page's sidebar
holds only **Back to dashboard**; the Review tile stays lit while you are on it.

## Post-game review

After each recorded win or loss, the Tapps Tracker desktop app opens a
**Victory** or **Defeat** window. It shows your deck, turn count and play or
draw when known. In Best-of-3 you get a prompt for each game, with its game
number. Draws, unknown results and games the tracker skips get no prompt.
The window centers over Arena. If the tracker can't locate Arena, it uses
the display with your pointer.

**You** shows the full Arena deck name and mana symbols from the decklist
you played. **Opponent** shows their deck and its colors when known. For a
constructed match, click the yellow pencil to adjust their colors and choose a deck
type or type your own. The preview updates as you edit. The × beside the deck drops
only the deck edit. In Best-of-3 the correction applies to the whole match.
You can restore the automatic name in Game Detail.

Choose any number of reasons under **What decided it?** or write a note.
**Save** records your changes together. You can also save just the deck
correction, which leaves the game's review status unchanged. **Skip**, the
top-right × and Escape close the window without saving. Returning to the Arena
menu or starting a new game hides the window. If you made changes, choose
**Resume game review** in the tracker menu to finish the newest draft.
Save drafts before quitting the tracker.

**Settings → Review → Post-game review** turns the prompt on or off for
future games. It starts on and works without the in-game overlay or an open
browser. **Review settings** in the window takes you to the switch and the
reason editor. Changes to the list apply the next time the prompt opens.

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
  loss from the oldest to the newest (gold: a reason, note or bookmark; grey:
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
    [AI Coach](AI_COACH.md)). **Opening hand** counts the cards you kept by
    type above their pictures. If you took a mulligan, the hands you saw
    appear first, with the cards you bottomed crossed out. Older games without
    that history show the mulligan count when available.

    Below the divider, **Their cards** shows the spells your opponent cast,
    with the first turn and cast count when known. Lands appear on one line.
    The revealed cards show how you saw each one, including discards, mills,
    cards exiled from hand or library and revealed draws.

    The life chart is followed by the **Timeline** and your note. As on the
    game page, use **Search Card or Text** with the event type menu and the
    **Everyone** (default), **You**, **Opponent** and **Game** buttons.
    **Game** shows events with no player attached. The filters stay in view as
    you scroll through turns in the recap. Point at a card name to see the card
    or click a time to open the replay there in a new tab. A game with no log
    keeps the rest of the recap. At the foot are the same reason chips and
    Nothing to learn (a pick shows on the card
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
    opens Settings → Review reasons (below). Before you pick any reason, this
    half shows a short message and **A note without a reason** (your notes
    that have no reason yet, with the chips).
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
learn**, has a note (from the game page or this page), or has a
bookmark saved during replay or explicitly marked reviewed. Saving a
moment during play leaves it pending. Each pending bookmark keeps its own
status even if a reason, note or another bookmark marks the game reviewed.
Picking a reason clears Nothing to learn. Marking Nothing to learn leaves
the reasons alone. A draw takes no reason.

## Game notes in Replay

Choose **Notes** or press **N** to pause and review the whole game. Pick
reasons, write a note, or do both. **Save** updates the same note and reasons
you see here and in Game Detail. **Cancel** or **Escape** discards your edits.
Use **Bookmark** at the right end of the bar for a comment about a particular play.

## Bookmarks

**During a game**, press **Alt+Shift+B** (**Option+Shift+B** on Mac) with
the overlay visible, use its bookmark icon, or choose **Bookmark now** beside
the Live Feed filters on the Live Scoreboard. Open the count next to the
button to see saved moments, newest first. The tracker marks the latest
recorded action even when you filter the feed. A second
press on the same action keeps one bookmark. The confirmation offers **Undo**
for two seconds and waits while you hover over it. If a pinned panel passes
clicks through, use the shortcut and remove mistakes on the scoreboard.
Games the tracker joined late or does not save have no live bookmarks.

**After the game**, an otherwise unreviewed loss with a pending bookmark
appears in **To review** and a win in **Worth a look**, even for a quick
game. Open **Game details → Your bookmarks** to jump to the moment,
**Mark reviewed** or **Remove** it. Game Detail and the replay list offer
the same actions. Removing a mark offers Undo and restores its prior status
if undone. On the Live Scoreboard, open **Last game bookmarks** in the
Live Feed to replay or remove a mark until the next game starts.

In a replay, **Bookmark** at the right end of the playback bar (or the **B** key)
pauses playback and opens a draft for that moment. Add an optional note
(at most 200 characters), then press Enter or click **Save**. Press Esc,
click **Cancel** or click outside to discard the draft. B is ignored while
you type in a field or while the
video export is open, and pressing it on a moment already bookmarked opens that
bookmark's note. Each bookmark is a gold pin hanging from the bar under the
table: point at it (or reach it with Tab) for its turn, time and note, and
click it to jump there. The previous and next buttons step between them; the
count beside them opens the list, where a row jumps to its moment, the pencil
changes the note and the cross removes it. Removing asks nothing and offers
**Undo** for a few seconds. A game holds at most 50. The exported video never
shows the pins or the button.

The game page's **AI Coach & Notes** (or **Notes & Reasons** with the AI Coach
off) folds a game's bookmarks into one **Bookmarks (N)** line in Your take; it
opens their list with their turn, time and note, each with **Open in replay**
(it comes back to the section, with the list open) and **Remove**; a game with
a replay and none says "Bookmark moments while watching the replay." in its
place. On this page a card says how many bookmarks its game has (a gold
pill), and **Game details** lists them above the timeline, each opening the
replay at its moment in a new tab. Notes show as you wrote them, like your
game notes. Below 900 px the lists and their review and removal controls
stay available. Replay links are hidden.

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
life management, Good matchup, Got lucky, Great win, Mana management, Opponent Early Concede, Opponent
mana trouble, Opponent misplayed, Play sequencing, Played well, Reading the
opponent, Sideboarding (best-of-three only), and Use of removal. The six that
name a part of the game rather than a mistake are on both lists; what you pick
on a win counts with your wins only. Each list is alphabetical, with your own
reasons after it, alphabetical too. A reason of your own that one of these now
names is offered once, as the built-in one; the games you gave it keep it. The tracker suggests nothing on a win: it cannot see your opponent's
draws.

**Your own reason** adds one in your words (1 to 30 characters, at most 50 of
them): as you type, the page offers a reason you already have before a new
one. Two spellings that differ only in case, spaces or punctuation are the same
reason ("Mana-Screw" is Mana screw). A reason added on a loss is shown on
losses, one added on a win on wins; adding a loss reason from a win (or the
other way round) shows it on both.

### Editing the reasons

**Settings → Review reasons** (after the AI cards) is where every reason is
edited, the built-in ones and your own. **Manage reasons** on this page and
**Edit reasons** on the game page open it, and the **(?)** at the card's top
right explains each control and how to tidy the reasons made from your tags. A **Losses | Wins** switch picks the side, and each reason
of that side is a row with the games that have it:

- **Shown** switches the reason on or off for that side only. A hidden reason
  stays on the games that have it and is still counted here; it is just no
  longer offered. Your own reasons are listed for losses and for wins, off on a
  side you never added them to. A built-in reason is listed on its own sides
  (Flood is never a win reason).
- **Rename** changes its name everywhere: the list, every game that has it and
  What repeats. A name another reason already has asks first ("Flood already
  exists. Move SUPERFLOOD's 1 loss to Flood?") and then merges the two.
- **Merge** moves a reason's games onto another reason you pick from a list
  and takes the first one off the list: the quick way to fold a reason used on
  one game into one you already have. A reason of yours whose name looks like
  another's says so under its row ("Similar to Flood") with **Merge into
  Flood** beside it, and the **Look alike** filter lists those rows. Nothing is
  merged until you confirm.
- **Delete** takes the reason off the list and off every game that has it. The
  confirmation says how many games, and how many of them go back to To review.
  **Undo** is offered for ten seconds. Deleting Flood or Mana screw also stops
  the tracker suggesting it. A deleted built-in reason is listed under the rows
  with **Add back**; it returns without the games it was removed from.
- **Add a reason** at the foot adds one for the side shown.

A renamed built-in reason is still the same reason to the tracker: a renamed
Flood is still suggested on a flood game. Settings → **Restore defaults** gives
the built-in reasons their names back, shows them again and returns the deleted
ones; the reasons you added are not touched.

### Tags became reasons

Older versions had a **Tags** line beside the reasons. Tags
were never counted, and the reasons do what they were for, so the line is gone
and the update turned every tag you wrote into a reason, once:

- A tag that matched a reason of that game's side (ignoring case, spaces and
  punctuation: "MANASCREW" is Mana screw) gave the game that reason.
- Every other tag became a reason of your own, marked **From your tags** in
  Settings. On each side it is shown when three or more games of that side had
  the tag, and hidden under that, so one-off tags do not fill the chips. A
  hidden one is still on its games and still counted.
- A tag that could not be a reason went into the game's note as a last line,
  "Tags: ...": a tag on a draw or an unfinished game, one over 30 characters,
  one naming the other side's built-in reason, and any past the limit of 50
  reasons of your own.

The Review page says once how many there are, with a link to Settings, where
the **From your tags** filter lists them to rename, merge, show or delete,
and **Look alike** picks out the ones that resemble another reason. The
text of your old tags is still in the database, untouched.

## Where it is stored

See the [Review API](REVIEW_API.md) for the response fields and local edits.

In the tracker's own database, on this computer: `game_reasons` (the reasons
picked on each game), `game_review_state` (Nothing to learn) and
`review_reasons` (your own reasons, each with a Shown switch per side),
`review_builtin_reasons` (the built-in reasons you changed) and
`review_reason_renames` (every rename and delete, so a backup from before it
does not bring an old name or a deleted reason back). The last two and the
switches come with the database update in migration 51: until the tracker has
opened the database once, the reasons can be picked but not edited. A note saved here is the game's note, the
same one Game Detail shows. The tables come with
the tracker's database update (migration 46): on a database the tracker has
not opened since, the page still shows your losses and the tracker's half, and
says to restart the tracker before reasons can be picked.

Bookmarks are in `replay_bookmarks` (migration 48), one row each: the game,
the moment, its turn and time, the note and when it was made. Migration 53
adds pending status and the time you marked a live bookmark reviewed.
Reviewed this week uses that time for live bookmarks. Without the table
(a database the tracker has not opened since) the replay shows no Bookmark
button and the pages list none.

Backups carry all of it (a merge adds what you do not have; a reason of yours
is shown on a side when either database shows it there, a reason you renamed
or deleted here stays that way, and an older backup's tags become reasons as
yours did; a backup's bookmarks are added to the same
games, each found again among this database's event rows, and one already here
is not added twice). **Reset tracker data** deletes the reasons, the Nothing to
learn marks and the bookmarks with the games, and keeps your list of reasons
(the ones you added and your changes to the built-in ones). Picked reasons
also appear with a game's note in the deck report, the game's PDF and what the
AI Coach reads. Saving reasons and notes keeps them in the local database.
Asking the [AI Coach](AI_COACH.md) for a review sends the previewed prompt
to your chosen provider.
