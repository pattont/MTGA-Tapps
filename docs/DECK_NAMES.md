# Opponent deck names and Matchups

Tapps names the opponent's deck from the cards they showed, using one published
file of deck names, and keeps a record of your games against each name. It needs
no AI key and no account, and nothing about your games leaves your computer. The
file is built by the maintainer once a week; trackers download it.

Not done yet: the file is not published. Until the bucket below exists, every
tracker uses the copy bundled with the app, and the daily download fails quietly.
Nothing has been checked in a running app during real games yet. The Opponents
section and the deck page's Matchups were checked with tests and on a copy of a
real database: the Overview section in headless Chrome (1440 px, both themes) and
headless Firefox (1440×800), the deck page's Matchups in headless Chrome (1440
and 1100 px, both themes). The name editor, Change, Rename and the Settings list of
renamed decks were checked with tests and on a dashboard over a database copy with
the server's answers stubbed in the browser: no real save or rename has gone through
a running dashboard yet. The numbers below come from the builder's own checks
and a read-only report on one history.

## What you see

- **Game Detail**: the Opponent Deck Type card shows the name ("Mono-Green
  Landfall" where it used to read "Mono-Green"), a line saying where it came from
  ("Matches current meta decks", "From its signature cards", "Named by Deck AI",
  "By its colors and cards", "Named by you", "Renamed from <automatic name>") and,
  when Deck AI named the deck differently, that name too. In a constructed game a
  **Change** button opens the name editor (below). Replays use the same name.
- **Live Scoreboard**: the "Looks like" line under the opponent.
- **In-game overlay**: the opponent panel's deck line. Beside a name from the file its
  "You" box stays empty: the only record at hand would be the colours', which is not a
  record against that deck (the Stream Kit and the Live Scoreboard show none either).
- **Stream Kit**: the `opponent` widget's deck name.
- **Brawl**: the commander stays the deck's name, and the deck type sits beside it
  ("Commander · Mono-Red Aggro"). Brawl gets no list or rule names.
- **Opponents** on the Overview and **Matchups** on each deck page (below).
- **Settings → Features → Deck naming**: a switch for the daily download, on by
  default, with the date of the file in use and its sources, and, once you have
  renamed a deck, the list of **Renamed decks**, each with its games and Remove.

## Where a name comes from

The evidence is the opponent's nonland cards seen over every game of the match:
each `game_card_summary` row of theirs (cards played, and cards milled, discarded or
exiled in view), each name once, copies not counted. Lands and "Card #N" rows are
left out. Their colours are the colour identity of those cards in the `cards` table;
a card of unknown colour adds none. Card names are compared lower case, front face
only.

With **fewer than three nonland cards** there is no name, and the colour name stays.

Then `deck_names.match` tries four steps in order and stops at the first that gives
a name. Its result carries the step (`list`, `rule`, `role`, `makeup`):

1. **Ladder lists** of the period holding the match's first game. A list is a
   candidate only if its colours hold every colour seen. Its score is the share of
   the seen cards it explains, each card weighted by how few lists hold it, so a
   seen card no list holds counts against all of them. A list needs three of the
   seen cards and the best score must reach 0.5. Lists within 0.08 of the best are
   close calls: the one with fewer colours not yet seen wins, then the more played
   one. A ladder name that is only colours ("Mardu") is not a name: the game goes on
   to the next steps, and a name found there takes that list's colours and period.
2. **Rules**: conditions on cards (all of these, one or more of these, two or more
   of these, none of these), judged on the seen cards alone. Of the rules that hold,
   the one with the most conditions wins; the format's own rules beat borrowed ones
   on a tie, then the order in the file.
3. **Role**: the role whose card list holds the largest share of the seen cards, at
   least 30% of them and at least two cards, gives "<colours> <role>"
   ("Azorius Control").
4. **Makeup**, with five or more nonland cards of known type and the format's
   cut-offs in the file: the share of creatures, the share of instants and sorceries
   and the mean mana value give Aggro, Control or Midrange.

**Every name is colours and a type**: "Mono-Red Aggro", "Azorius Flash", "Naya World
War Hulk" (a type may be several words). A list or rule name with no colour word
("Lifegain", "Walkers") gets the colour word of the match's colours in front: the list
deck's own colours for a list name, else the colours seen. With no seen card of known
colour the name stays as it is. Colour words are the names `color_combo_label` gives
one to three colours, "Mono X" with a space, `4c`, `5c`, `4-Color`, `5-Color`,
`Four-Color`, `Five-Color`, `Colorless` and `No-Color`; the named four-colour words
(Dune, Glint, Glint-Eye, Ink, Ink-Treader, Witch, Yore) count only in a ladder list's
name, and the tracker itself writes four colours as "4c". `deck_names.split_name`
splits a name into its colour word and type. Names stored before this rule are
corrected once by a background pass after launch (`deck_names_colour_words`, watermark
`deck_names_colour_words` in `maintenance_state`), which reads only the matcher's own
names, never Deck AI's or yours.

**One name for a type.** Some types are another type under another name: Lifedrain is
Lifegain. `deck_names.TYPE_ALIASES` lists them (a type, without regard to case, and
the type it becomes; one line each), and `deck_names.canonical_name` writes a name's
type under its one name ("Orzhov Lifedrain" reads "Orzhov Lifegain"; only a whole type
is aliased, and the colour word stays as written). The file's list and rule names are
read through it, whatever file is in use, so the matcher, the format's types and Deck
AI's vocabulary never offer the old type, and the builder merges the two names' lists
into one deck. Deck AI's replies are stored through it too. Names stored before an
alias existed, in every period, are written over once by a background pass after
launch (`deck_names_aliases.apply_type_aliases`, before the colour-word pass; watermark
`deck_names_type_aliases`, by opponent `participants.rowid`, at a version worked out
from the table, so adding an alias reads every row once more): the matcher's names and
Deck AI's names, never names you set. A rename rule on an old name moves to the new
name; when a rule on the new name already exists it wins, and a rule that would now
rename a name onto itself goes.

**Brawl** uses steps 3 and 4 only, with the colour identity of the opponent's
commanders as the colours (the cards seen when no commander is recorded).

The format comes from the match's queue through `format_normalizer.deck_pool`:
`standard`, `alchemy`, `explorer` (Explorer and Pioneer queues), `historic`,
`timeless` or `brawl`. Events take the pool from the format word in their id.
Limited, Midweek Magic, Jump In! and Color Challenge have none and are never named.

A game's start is stored as local time without a zone; it is read in this
computer's zone before it is compared with the file's periods, so a game near a
period change lands in the right one.

### Which name is shown

One rule, in Python (`deck_names_games.shown_name`) and in SQL (`shown_name_sql`),
used by every page:

1. a name you set for the match (source `user`);
2. a `list` or `rule` name;
3. the Deck AI name;
4. a `role` or `makeup` name;
5. the colour name.

Then, for any of 2 to 4, a rename rule on that name shows the rule's name instead,
with source `renamed`. Fixed names come first so a deck reads the same in every game
and the matchup records add up. During a game the live pages try the commander (Brawl), then a list or rule
name, then the guess from your own Deck AI-named history, then a role or makeup
name, then the colours, and rename rules apply to those names too (the rules are kept
in memory, so a poll makes no query). Live naming uses the current game's cards only;
the stored name uses every game of the match.

### Types, and Deck AI's vocabulary

A format's **types** (`deck_names.deck_types`) are the type parts of its newest
period's ladder list names, most played first, then of its rule names, then the six
roles Aggro, Midrange, Control, Ramp, Combo and Tempo, each once.
`GET /api/deck-types?format=<raw format>` returns them as `{"types": [...]}` for the
name editor: `[]` for no format or one with no deck pool, the six roles when no file
can be read. It reads no database.

Deck AI's prompt asks for "<colour word> <type>": a type from the format's list when
one fits (at most 40 are listed, most played first), otherwise one of the six roles.
The colour word must name colours among the cards seen (`fits_seen_colors`, as
before). A reply in that shape with another type is kept. Still one request per game
on a background thread, and stored Deck AI names are not changed.

## The file

`deck_names.json`, schema 1. It holds the date it was built, its sources, and per
format (`standard`, `alchemy`, `explorer`, `historic`, `timeless`, `brawl`):

- **rules**: a name, whether the colours go in front of it, the card conditions,
  and whether the rule is the format's own or borrowed;
- **roles**: Aggro, Control, Midrange, Ramp and the like, each a list of typical
  cards;
- **makeup**: the Aggro / Midrange / Control cut-offs, marked `provisional` when they
  were not tuned on the format's own lists;
- **periods**: the ladder's meta periods, each with one entry per deck name: how
  much it is played, its colours, whether the name is colours only, and the share of
  its lists holding each nonland card (5% or more). No win rates and no single lists.

Bo1 and Bo3 ladders of a format are merged into one entry per name. The reader
(`deck_names.parse_file`, `parse_bytes`) is strict: at most 8 MB, schema 1 only, and
fixed limits on periods, decks, cards, rules, roles and name lengths; anything outside
them raises `DeckFileError` and the file is not used. Unknown keys and formats are
ignored.

### Where it comes from

- **Download**: `https://decks.tappstracker.com/deck_names.json`. The tracker checks
  at most once a day, on a daemon thread started after "Now ready to track", with the
  ETag of the last download (`If-None-Match`). A new file is read in full before it
  replaces the old one, so a bad download never costs the last good file. A failed
  or offline check shows nothing to the player and is retried the next day. The copy lives in
  `<data dir>/deck_names/` with a small `state.json` (time of the last check, ETag).
- **Bundled copy**: `src/mtga_tracker/assets/deck_names.json`, shipped in every
  build. The tracker uses whichever valid copy has the newer `built` date, so an app
  update with a newer bundled file wins over an old download, and a damaged download
  falls back to the bundled copy.
- **What the app sends**: one GET request for that file, with a fixed User-Agent and
  the stored ETag. Nothing about your games, decks or account.

`MTGA_TRACKER_DECK_NAMES_URL` points a test build at another address;
`MTGA_TRACKER_DISABLE_UPDATES=1` (the same switch as the app updater) keeps the
download thread from starting.

### The Settings switch

**Settings → Features → Deck naming** (after Buy on Paper) turns the daily download
on or off (`settings.json` `deck_names.update`, on by default; `POST
/api/settings/deck-names {enabled}`). Off stops the download only: naming goes on
with the file already in use. **Restore defaults** turns it back on.

## How names are stored

Three nullable columns on `participants` (migration 40): `deck_match` (the name),
`deck_match_source` (`list`, `rule`, `role`, `makeup`, or `none` when the match was
tried and nothing was found) and `deck_match_period` (the ladder period). NULL means
never tried.

- **At game end**, after the game's card rows and derived values are saved, the
  tracker names the match from all its games so far and writes the name to the
  opponent's row of each of them, so a Bo3 match has one name. A failure is reported
  ("deck name") and never costs the game.
- **A stored name is never replaced by a weaker one** (list over rule over role over
  makeup over none). When a later game of the match gives a weaker result, the
  stronger stored name is kept and written to every game of the match.
- **A game stays untried** while the file has no data for its format, so a later file
  with that format still names it: the history pass does, at the first launch after
  that file arrives.
- **Older games** are named by a background pass after launch (`fill_history`),
  newest match first.
- **A new file** starts a re-match (`rematch_current`): matches whose first game
  started in a format's open period and that no list named are named again. Older
  periods and list names are left alone. A download starts it at once; at launch, once
  the history pass is done, it runs when the file in use is newer (`built`) than the
  one the last completed re-match used, so an app update with a newer bundled file
  does the same. That date is kept in `maintenance_state` (`deck_names_rematch`); a
  stopped re-match does not record it, and the first launch with deck names records
  it without a re-match (the history pass has just used that file).

Both passes run on daemon threads with their own connection, 50 matches a
transaction under `game_derived.WRITE_LOCK` (a batch held it about 40 ms on a warm
1,300-game copy), and stop with the tracker. Matches whose format has no pool are
left out in SQL, so they are not read again at every launch. Each match is named in
a savepoint: one whose naming fails is reported once ("could not name match"),
loses only its own writes and has its untried rows marked `none`, and the batch goes
on, so one bad match never stops a pass.

A name you set has source `user`. It ranks above every name the matcher gives, so
no game-end write, history pass, re-match or colour-word pass replaces it, and a later
game of the match gets it too.

A reset empties the columns with the games; backups carry them with `participants`.
The dashboard reads them only when they exist (it never migrates) and its cache
follows the stored names.

## Names you set

Two actions share one editor: five colour toggles set to the colours shown, the colour
word worked out from them, a Type box that takes any text up to 30 characters, and
suggestions that narrow as you type (the format's types, then the types you have used;
"Use “<text>”" for a new one; the first eight until "Show all"), above a "Will read:
<name>" line. A type is trimmed, runs of spaces inside it become one, and an empty type,
one over 30 characters or one with a character that does not print is refused.

- **Change (one match).** On the game page, in the Opponent Deck Type card of a
  constructed game. It saves the name on the opponent's row of every game of the match
  with source `user`, shown before every other name. **Use the automatic name again**
  clears it and names the match again at once with the file in use (with no file, the
  next history pass names it). `POST /api/game/deck-name` `{game_id, colors, type}` or
  `{game_id, reset: true}`: 400 for bad colours or type and for Brawl or Limited games,
  404 for an unknown game, 409 on a database the tracker has not opened since the
  update.
- **Rename (a name, everywhere).** On an opponent deck's page (`#/matchup/<name>`):
  beside the name for one name, beside each entry of "Names in this group" for a group; never beside a name you
  set yourself (source `user`), which a rule does not rename. It is a
  standing rule, not a rewrite: wherever a stored name other than one you set matches
  the rule's old name (without regard to case), it is shown as the new name with source
  `renamed`, so new games follow it and removing it shows the automatic names again.
  The dialog says how many games carry the name now (leaving out games you named
  yourself). Rules never chain: making B→C repoints A→B to A→C, making A→B while B→C
  exists stores A→C, making A→B while B→A exists removes B→A, and a rule onto its own
  name is refused. A new name that differs from an existing one only in case takes the
  existing spelling. `GET /api/deck-renames` (`{renames: [{from, to, games}],
  used_types, ready}`, with `?name=` also `games`; `ready: false` on an older database),
  `POST /api/deck-renames` `{from, colors, type}`, `POST /api/deck-renames/remove`
  `{from}` (409 on an older database, 404 for no such rule). Settings → Deck naming
  lists the rules, each with Remove.

The three writes take only JSON from the local dashboard, like the other POSTs, and
hold `game_derived.WRITE_LOCK`. The rules live in `deck_name_renames` (migration 41:
`from_name` unique without regard to case, `to_name`, `created_at`). With no rules,
every query and payload is what it was. With rules, each opponent row costs one indexed
lookup where the shown name is read; on a 13,520-game copy with 10 rules covering the
most common names (a fifth of the games) the Overview built in the same time as with
none (0.55 s) and `matchup_detail` took 0.06 s instead of 0.05 s. Backups carry the table; a merge adds the
backup's rules by `from_name`, the local rule winning, and Reset tracker data empties it.

## The Opponents section and Matchups

The records against each name are counted the same way everywhere:

- by the shown name, over the page's filters;
- **Not named** holds the games whose opponent has only a colour name. It always
  sorts last and does not open;
- Game 1 and Games 2–3 count only Bo3 matches, by Arena's own game number, so a
  filter that leaves out game 1 never makes game 2 the first;
- win rates over fewer than five decided games are shown faint, in brackets;
- constructed games only: Brawl (its matchups are the commander tables) and formats
  without a pool are left out.

Each name also gets colour pips and a tag for where it came from (**Meta list** for
`list`, **Archetype** for `rule`, **Deck type** for `role` and `makeup`, **Deck AI**,
**Yours** for a name you set, **Renamed**).
The colours are the ones the name states when its first word is a one-, two- or
three-colour name ("Azorius Control", "Mono-Red Aggro") or "5c"; four-colour words
are not read, since they start ordinary deck names ("Dune Chanter Ramp"). Otherwise
they are each colour seen in at least half of that name's games that showed any
colour, or the single most seen. The tag is the source most of its games gave.

**Grouping.** Each name also has a `type` (the name without its colour word) and a
`group` (`deck_names.group_of`): the type alone, except for the six roles, which keep
their colours. "Mono-White Lifegain" and "Orzhov Lifegain" are both "Lifegain";
"Azorius Control" stays apart from "Dimir Control". The Overview grid and the deck
page's Opponents section show one row per group, labelled by its name when it holds one
and by the group otherwise, with the pips of its most-faced name and a tag only when
all its names share a source. A switch beside the search box, **Group: Archetype |
Exact name** (kept in the browser, Archetype by default), shows the exact names
instead. It is hidden when the payload has no groups (an older tracker), which then
shows exact names. A group's page covers all its names and lists "Names in this
group", each with its games. Its address names only the group
(`#/matchup/<group>?group=1`); `GET /api/matchup?group=<group>` finds the names with
`_matchup_deck_info` over the games in view, the same names the grid row holds.
(`opponent_deck` may also be given more than once for a list of names.)

**On the Overview**, the Opponents section sits directly after Decks, with its own
nav entry:

- tiles for the opponent deck faced most, the best matchup and the toughest (those
  two need 8 decided games, 5 on a deck page; the toughest is left out when its rate equals the
  best's);
- **Decks**: a grid with a row per opponent deck (pips, tag, and a bar for how often
  it is faced, scaled to the most-faced named deck) and columns for all your decks
  and your seven most played decks. A cell is the win rate over W-L on a red-to-green
  tint that reaches full strength at five decided games. Every column sorts (most
  faced first by default), you can search, and 12 rows a page;
- **Colors**: the same grid by opponent colour combination; a colour links to All
  Games for those colours;
- **People**: the 50 most faced opponents in view, 15 a page with full pagination,
  and the All opponents link for the rest.

The chosen view is remembered in the browser. An opponent deck (its name, a cell or a
tile) links to its own page, `#/matchup/<name>`: its record, with On the play and On
the draw beside it in the header over the art of the card it played against you most;
Ranked and Casual cards (Ranked: a queue whose label says "(Ranked)"; Casual: every
other queue and event, the word Deck Manager uses; a side with no games shows a dash);
then, with Bo3 games in view, Best-of-1 and Best-of-3 cards, the
Best-of-3 card holding the match record (each match once) and Game 1, Game 2 and
Game 3 by Arena's game number (Best-of-3 alone, full width, when every game was Bo3);
your decks against it, the 12
nonland cards that deck played in the most games (from 3 games), and the last 30
games across the page, with the Overview's Recent Games columns (a group's page adds
each game's opponent deck), each linking to its game page. A game page's Opponent Deck
Type links back to the matchup of its exact name when the matchup page counts the game
(constructed, with a deck name rather than a colour label). The address carries the exact name, or the
group's name with `group=1`, and the Overview's deck, format, days, since and until
filters, so the page opens the same in a new tab. Back returns to the Overview at the
Opponents section, with the grid's sort, page and search as they were (kept for the
browser tab's session).

**On each deck page**, one Opponents section (after Formats) looks like the
Overview's: the same tiles, Decks / Colors switch (and Commanders, for a deck that has
faced commanders), search and grouping, over this deck's games. Decks has a Record
column, and Bo3 game 1 and Bo3 games 2–3 columns when the rows hold Bo3 games; Colors
has the Best Against / Worst Against cards and a Record column. A named deck links to
its page with this deck as the filter, which then leaves out "your decks against it";
Back returns to the section with its view, search, sort and page. It replaces the
Matchups and Vs Opponent Colors sections.

The open deck is read from `GET /api/matchup?opponent_deck=<name>` (repeated for a
group) with the page's filters. The rest comes with the page.

## Maintaining the file

Everything below is for the maintainer. The builder runs on the maintainer's Mac,
never in CI and never in a tracker. It is in the repository like any other script, so
how the file is made is open.

### Running the builder

```bash
venv/bin/python scripts/build_deck_names.py --previous none   # first run, ./deck_names.json
venv/bin/python scripts/build_deck_names.py                   # weekly, from the published file
venv/bin/python scripts/build_deck_names.py --bundle --out /tmp/deck_names.json  # the app's copy
venv/bin/python scripts/build_deck_names.py --publish         # and upload it
```

- `--previous` is the file the build starts from: a path, a URL, or `none` for a
  fresh start. The default is the published file. A missing or failing `--previous`
  stops the run, so the very first run says `none`. Until the bucket exists, start
  from the bundled copy: `--previous src/mtga_tracker/assets/deck_names.json`.
- `--out` is where the file is written (default `./deck_names.json`). `--bundle` also
  writes `src/mtga_tracker/assets/deck_names.json`; run it before tagging a release
  (see [RELEASING.md](RELEASING.md)) with `--out` pointing outside the checkout (for
  example `--out /tmp/deck_names.json`), and commit only the bundled asset.
- `--publish` uploads the file (below).

Run it on a machine with Arena installed. The builder reads Arena's local card
database for each card's type, colours and mana value; without it, lands and colours
come from MTGOFormatData's card list alone, no format gets makeup cut-offs, and Brawl
gets the starting values.

What a run reads:

- untapped.gg's ladder data for each format's open period, Bronze to Platinum, Bo1 and
  Bo3 events, through the Deck Finder's ladder scraper: the periods list, the tags,
  and per event the archetypes and the deck lists, one second apart. That is 26
  requests on a weekly run. When the starting file lacks the period that just ended
  (a first run, or the week a period changes), it reads that period too: 46 requests.
- MTGOFormatData's repository as one zip (rules, role lists and card colours for
  Standard, Pioneer, Modern, Legacy, Vintage and Pauper), MIT licence.
- `deck_rules/` in this repository.

An event the source has not computed yet (it answers with an empty body) is asked
twice more, 5 seconds apart, then skipped for the run and reported as "Not ready this
run".

The file keeps the newest four periods per format. Rules: the format's own
MTGOFormatData rules (Standard for `standard`, Pioneer for `explorer`) and
`deck_rules/<format>/` first, then rules borrowed from the other formats that pass
vetting against the format's ladder lists. Role lists are pooled from every format.

The first build, on 2026-11-27, came to 633 KB with two periods a format. Its
known-answer test named the right deck 94% of the time in Standard and Alchemy, 90%
in Explorer and Timeless, and 87% in Historic. Makeup cut-offs passed only for
Standard and Alchemy, Timeless has no role lists, and Brawl's cut-offs are a
provisional copy. On one real history (268 Standard games since 2026-09-29) the
report script named 43% of games from lists (75% in ranked, 34% in unranked Play)
and 71% in all.

### What it checks

Each format is checked on its own before anything is written:

- **Known answer**: 2,000 hands of five cards dealt from the format's newest ladder
  lists, each named with everything the new file holds for the format. Of the hands
  it names, at least 85% must get the list's own name.
- **Borrowed rules**: over the format's ladder lists (each list's cards at a share of
  0.5 or more), a borrowed rule must fire on some list, 70% of the play it fires on
  must belong to at most three names, and a colour word in its name must fit 80% of
  that play exactly. Otherwise it is left out.
- **Roles** are written only when hands dealt from lists whose name ends in Aggro,
  Midrange or Control get the right role at least 80% of the time.
- **Makeup** cut-offs are tuned over 162 combinations on the same hands and written
  only when the best is right at least 75% of the time.
- **Brawl** gets the pooled roles and cut-offs tuned on its own ladder lists when
  their names carry a role, the lists pass the source checks below and the tuning
  passes. Otherwise it gets a copy marked
  provisional of the cut-offs written this run for Historic, else Standard, else
  another format, else the starting values (Aggro at 50% creatures or more and a mean mana value of
  2.3 or less; Control at 20% creatures or fewer, or 25% or fewer with 40% instants
  and sorceries). No rules and no lists.

**Held back** (the run goes on): a format whose new open period has not been
computed, has no decks, fails the known-answer test, or is a new period (an id the
previous file does not hold for the format) with under half the names of the previous
file's newest one keeps the previous file's periods (none without a previous file)
and still gets its rules, roles and makeup. The run prints "Held back <format>:
<reason>". A new period can be under a day old and thin in the week periods change,
which is why it is held back rather than refused.

**Left out** (the run goes on): a period that just ended is dropped when it is not
ready, has no decks, fails the source checks below or fails the known-answer test.
Brawl's own ladder lists are dropped when they fail the source checks; Brawl then
takes the provisional cut-offs. The run prints "Left out for <format>: <reason>".

**Refused** (nothing is written or uploaded, exit 1):

- no format other than Brawl has a new open period with decks;
- a format's open period, the same period id as the previous file's, has under half
  the names it had there (the source broke);
- over 5% of a format's lists fail to decode, or over 5% of its card entries have no
  name;
- for a format with no previous periods, unnamed "Archetype N" lists hold over half
  the play;
- reading the ladder fails (other than an event that is not ready), or the tracker's
  reader refuses the new file, its 8 MB size cap included (checked on the exact text
  before it is written or uploaded).

`--publish` without the env file stops before building and exits 2.

### The report script

`scripts/deck_names_report.py` shows what the matcher would name in a tracker
database, without writing to it (the database is opened read-only):

```bash
venv/bin/python scripts/deck_names_report.py --db data/mtga_tracker.sqlite3 \
    --file deck_names.json --since 2026-09-29
```

It names each match the way the tracker does and counts per game: by format, by
queue and by nonland cards seen for the most played format, the share named by each
step, and the most given names. Stored names are never read, so it works on a
database without the new columns. Without `--file` it reads the file the tracker
uses. Its output describes your own history: keep it out of git.

### Setting up the bucket (once)

The address says what it serves, `decks.tappstracker.com`, because the hostname is
what a firewall prompt or a network monitor shows a player, and what the README's
list of connections names. The file is in a bucket, not the website's repository: a
file this size committed weekly would grow that repository and rebuild the site each
time.

Steps follow Cloudflare's R2 documentation as read on 2026-11-27; dashboard labels
may have moved since.

1. **Create the bucket.** Cloudflare dashboard, **R2 object storage**, **Create
   bucket**. Name it `tapps-deck-names`, leave the location automatic and the storage
   class Standard.
2. **Give it the address.** Open the bucket, **Settings**, and under **Custom
   Domains** select **Add**. Enter `decks.tappstracker.com`, **Continue**, check the
   DNS record it proposes, **Connect Domain**. The domain must be a zone in the same
   Cloudflare account as the bucket, which `tappstracker.com` is. Leave the bucket's
   `r2.dev` public address off: Cloudflare offers it for non-production traffic only.
3. **Make the upload token.** On the R2 page, under **Account Details**, select
   **Manage** beside **API Tokens**, then **Create Account API token**. Permission:
   **Object Read & Write**, limited to the `tapps-deck-names` bucket. Create it and
   copy the **Access Key ID** and **Secret Access Key**; the secret is shown once.
4. **Store the token on the Mac**, outside any repository, in
   `~/.config/tapps-tracker/deck-names-r2.env` with mode 600:

   ```
   R2_ACCOUNT_ID=<the account id shown on the R2 page>
   R2_ACCESS_KEY_ID=<from step 3>
   R2_SECRET_ACCESS_KEY=<from step 3>
   R2_BUCKET=tapps-deck-names
   ```

   The builder uploads through R2's S3-compatible endpoint,
   `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`, with boto3, which only the
   maintainer's machine needs: `venv/bin/pip install -e '.[deckdata]'`.
5. **First upload and check.** Run the builder with `--publish` (and `--previous`
   pointing at the bundled copy, since nothing is published yet). It uploads
   `SOURCES.txt` (the sources and MTGOFormatData's licence) and `deck_names.json`,
   with `Content-Type: application/json` for the file and a one-hour
   `Cache-Control`. Then:

   ```
   curl -sI https://decks.tappstracker.com/deck_names.json
   ```

   should answer 200 with an `ETag`, and the same request with
   `-H 'If-None-Match: <that ETag>'` should answer 304. The tracker's daily request
   depends on that.
6. **Schedule it** (below).

The token can write to this one bucket and nothing else. If it leaks, delete it under
**API Tokens** and make another; nothing in the app or the repository holds it.

### Scheduling it

`scripts/com.tappstracker.decknames.plist.example` is a launchd job that runs the
builder with `--publish` on Fridays at 06:00, writes the file to
`~/.config/tapps-tracker/deck_names.json` and its output to
`~/.config/tapps-tracker/deck-names.log`. Ladder periods start on Tuesdays at 16:00
UTC, so by Friday a new period has a few days of lists behind it (a Wednesday run
could meet one under a day old). It starts from the published file, so load
it only after the first upload. Copy it to `~/Library/LaunchAgents/`, replace the
placeholder paths with the checkout and the account (launchd does not expand `~`),
then:

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.tappstracker.decknames.plist
```

A refused or failed run changes nothing online and leaves its reason in the log.

### Adding a rule or an alias

Both live in `deck_rules/` and take effect at the next build.

- **A rule**: `deck_rules/<format>/<Name>.json`, where `<format>` is `standard`,
  `alchemy`, `explorer`, `historic` or `timeless`, in MTGOFormatData's archetype
  shape:

  ```json
  {
    "Name": "Mono-Red Fling",
    "IncludeColorInName": false,
    "Conditions": [
      {"Type": "InMainboard", "Cards": ["Fling"]},
      {"Type": "OneOrMoreInMainboard", "Cards": ["Card A", "Card B"]}
    ]
  }
  ```

  Condition types: `InMainboard` (all of these), `OneOrMoreInMainboard` and
  `TwoOrMoreInMainboard` (each also as `...InMainOrSideboard`, which counts the same
  as its main-deck form: `InMainOrSideboard` is "all of these"), and `DoesNotContain`
  or `DoesNotContainMainboard`. `DoesNotContainSideboard` is ignored (the tracker sees
  no sideboard), and a rule that needs a sideboard card is left out.
  `Variants` are rules of their own, each with the archetype's conditions plus its
  own. A file that does not parse is skipped
  without a message, so check the JSON. Our rules count as the format's own: they go
  in first, are never vetted, and win a tie against MTGOFormatData's. A fixed name
  is the way to pin a deck whose colour identity misleads ("Mono-Red Fling" for a
  red deck with one two-part card whose other half is black).
- **An alias**: `deck_rules/aliases.json` maps a ladder name to the name it should
  become, so two names for one deck end up as one entry:
  `{"Orzhov Aristocrats": "Orzhov Sacrifice"}`. Aliases apply to ladder names only,
  not to rule names or Deck AI names. A type that is another type under another name
  (Lifedrain for Lifegain) goes in `deck_names.TYPE_ALIASES` instead: it covers every
  colour combination, every source and the names already stored, and needs no new
  build (see "One name for a type").

Then run the report script against a history before and after, and check that only
the names you meant changed.
