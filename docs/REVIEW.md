# Review page

Your losses, one at a time, and what keeps coming back. Open it from **Review**
at the bottom of the sidebar (the violet tile above Replay), or at `#/review`.
The page's sidebar holds **Back to dashboard** and **To review**.

## What the page shows

- **Filters.** Deck and Format, as on the Overview, and a 7 days / 30 days /
  90 days / All time switch (30 days by default). Periods are whole calendar
  days, like every "last N days" in the dashboard. All three are in the
  address (`#/review?deck=...&format=...&days=7|90|all`), so a link opens the
  same view.
- **Your losses.** How many losses of the period are reviewed, one mark per
  loss from the oldest to the newest (gold: a reason, note or tags; grey:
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
  **Share** and **Watch replay**. A loss with a saved AI game review says
  **Second opinion saved**.
  - **Game details** opens a recap of the game over the page, to help you
    remember it; the list, the tab and where you were stay as they were. It
    shows the result, the opponent's deck and colours, your deck, the format
    and the date, the card's facts, the kept hand as cards (mulligans in
    words), life by turn, **Turn by turn** (one row a turn: whose turn it was,
    what you played, what they played, and both life totals after it; point at
    a card name to see the card), their cards you saw (not lands, most played
    first, up to 10) and your note. A game with no log keeps the rest and says
    so. At the foot: the same reason chips and Nothing to learn (a pick shows
    on the card behind it at once), **Open game page**, **Share** and **Watch
    replay**, and **Previous** / **Next** with "3 of 58", which step through
    the losses of the list you are on (same tab, order and filter); the left
    and right arrow keys step too, except while typing. It reads the game
    page's own data when it opens, and shows no player's name, only the decks.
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
    out. Pick a row to list those losses on All losses.
- Under about 1080 px of page width What repeats moves above the list.

## What counts as reviewed

A loss is reviewed when it has a reason, is marked **Nothing to learn**, or has
a note or tags (from the game page or this page). Everything else is to
review. Picking a reason takes Nothing to learn off; marking Nothing to learn
leaves the reasons alone.

## The reasons

Misplay, Missed lethal, Bad keep, Mana screw, Flood, Bad matchup, Unlucky,
Tilted, and Sideboarding (best-of-three games only). **Your own reason** adds
one in your words (1 to 30 characters, at most 50 of them): as you type, the
page offers a reason you already have, or one of your older tags, before a new
one. Two spellings that differ only in case, spaces or punctuation are the
same reason ("Mana-Screw" is Mana screw). A hidden own reason stays on its
losses and is still counted; adding it again shows it again. Reasons are for
losses only.

Older free-text tags are never changed: **Add as a reason** gives the reason to
every loss holding one of the group's tags.

## Where it is stored

In the tracker's own database, on this computer: `game_reasons` (the reasons
picked on each game), `game_review_state` (Nothing to learn) and
`review_reasons` (your own reasons). A note saved here is the game's note, the
same one Game Detail shows; your tags stay as they were. The tables come with
the tracker's database update (migration 46): on a database the tracker has
not opened since, the page still shows your losses and the tracker's half, and
says to restart the tracker before reasons can be picked.

Backups carry all three (a merge adds what you do not have; your own list and
its hidden marks win). **Reset tracker data** deletes the reasons and the
Nothing to learn marks with the games, and keeps your own reasons. Picked
reasons also appear beside a game's tags in the coach report and in what a
second opinion reads. Nothing on this page is sent anywhere.
