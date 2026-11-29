# Opponent deck names and the matchup table: design

**Status (2026-11-27): built, needs a live check.** The design below was built as
the [implementation plan](opponent_deck_names_plan.md) describes; where the build
differs, see "As built" at the end. Section 8a, the Opponents section, was built on
2026-11-28 from [its own plan](opponents_section_plan.md), and section 8b (two-part
names, grouping, Deck AI's vocabulary and names the player sets) on 2026-11-29 from
[its plan](deck_name_editing_plan.md). Current behaviour, the
bucket setup (section 2a) and the builder's use are in the
[deck names guide](../DECK_NAMES.md). Left: publish the file from the bucket (until
then trackers use the bundled copy), a live check during real games on macOS and
Windows 11, a browser layout check of the Deck naming card, and Change and Rename
tried against a running dashboard (so far checked with tests and stubbed answers). The matcher's
numbers below were measured with a throwaway script against one real history.

## Why

Without an AI key, a player sees only the opponent's colours. With one, the names are
free text: one history of 581 AI-named games holds 195 different names, 106 of them
used once. A record against a deck needs the deck to carry the same name every time,
so neither state supports a matchup table.

The aim: every player gets a name for the opponent's deck from one fixed list of
names, for free, and a table of their record against each deck.

## What the player sees

- **A deck name** wherever the opponent's deck is shown today (Game Detail's Opponent
  Deck Type, the Live Scoreboard, the overlay's opponent panel, the Stream Kit
  opponent widget, replays): "Mono-Green Landfall" where it now reads "Mono-Green".
- **A Matchups table** on the deck page and the Overview:

  ```
  Matchups                                  [Search]
  Opponent deck          Games   Record   Win rate   Game 1   Games 2–3
  Mono-Green Landfall      14     9-5       64%        -         -
  Mono-White Auras         11     4-7       36%       40%       33%
  Orzhov Sacrifice          3     2-1      (67%)       -         -
  Not named                41    22-19      54%
  ```

  Win rates under five games are shown faint and in brackets. The Game 1 and
  Games 2–3 columns appear only when the games in view include Bo3 matches. On the
  Overview each row opens to the player's own decks against that deck.
- **In Brawl**, a deck type beside the commander: "Mono-Red Aggro". It says what the
  deck does and in which colours; it is not a list match.
- **A Settings card, "Deck naming"**, with a switch, on by default. Draft text:
  "Deck naming rules, updated daily. Tapps downloads the current meta decks and
  compares the cards your opponent plays with them to name the deck you are facing,
  so you can see which decks beat the ones you play. Nothing about your games is
  sent."

## Goals

- A name from a fixed list for as many constructed games as the evidence supports,
  with no key, no account and nothing sent from the player's machine.
- Names for games already recorded, filled in once in the background.
- Works offline from the last file downloaded, and from a copy shipped in the app
  before any download.
- One name per Bo3 match.

## Not in this work

- Limited formats.
- Brawl in the Matchups table. Its matchup tables are the commander tables the
  Overview already has; Brawl gets the deck type only.
- A panel of candidate lists with links to the exact list, and sideboard-aware
  matching. Both stay possible later.
- Learning names from players' games. It would need data to leave their machines.
- Any change to the AI call: still at most one per finished game, still opt-in.
- A sideboard guide per matchup (the next piece of work; it reads these names).

## What would make it a failure

- A specific name shown on thin evidence. Under three nonland cards seen, the colour
  name stays.
- A name that changes in old games every week. A stored name is kept.
- Any wait or failure in live tracking, at game end or at launch because the file is
  missing, old or malformed.
- Every tracker fetching deck sites. Only the maintainer's builder does; trackers
  read one file from the project's website.

## What exists today

- `participants.deck_archetype`: the opt-in AI name, written after the game.
- `live_api._archetype_guess`: a live guess from the player's own AI-named history.
- The colour name (`colors.color_combo_label`) as the fallback everywhere.
- `dashboard._matchup_rows`: own deck by AI name, already in the Overview payload
  (`matchups`), shown nowhere.
- `game_card_summary`: the opponent's cards seen per game. `game_derived.opp_revealed`:
  their colour letters.
- Deck Finder's `scrapers/untapped.py` and `untapped_deckstring.py`: read untapped.gg's
  ladder archetypes and lists for Standard.
- `paper_prices.py`: the pattern for a daily background download cached in the data
  folder, with a Settings switch.

## What was measured (2026-11-27)

One history, 1,324 Standard games, read-only. Evidence is the opponent's nonland cards
seen in the game.

| Method | Result |
| --- | --- |
| Ladder lists, known answer (random cards dealt from a list) | 4 or more cards: 93-97% named, the name right 92-95% of the time. 3 cards: 75% named, 91% right |
| Ladder lists, 263 games inside the two periods the source still serves | 42% named: ranked 71% of 59, unranked Play 34% of 204. 44 games showed under 3 nonland cards |
| Ladder lists, then card rules, then a colours-and-role name, same 263 games | 59% named |
| Card rules alone, all 1,324 games | 24% named |
| Card rules, then a colours-and-role name | 32-48% named, depending on the bar |
| The role name, known answer (cards dealt from ladder lists whose own name ends in a role word, 30% bar) | 5 or more cards: 29-38% named, the role right 90-96% of the time. 3 cards: 78% right. Decks outside the ladder lists are not covered by this test |
| A role from what the cards are (creature share, instant and sorcery share, mana value), known answer on 1,118 ladder lists named Aggro, Midrange or Control | 5 or more cards: 79-81% right. Aggro 84-89%, Control 88-90%, Midrange about half (a cheap creature deck called Midrange reads as Aggro). The cut-offs were set by eye on the same lists, so this is a ceiling for them |
| Ladder names per format | Standard 129 and Historic 85, all real names. Explorer: 26 of 78 names are colours only, 62% of play. Timeless: 26 of 32, 94% of play |
| Every format's rules on Timeless and Explorer ladder lists | They supply the missing names (Mardu lists: Energy; Sultai: Reanimator; 5-Color: Omniscience; Mono-Black: Scam) and some wrong ones (Golgari Midrange: Vintage's Blue Control) |
| Role lists pooled from every format, 5 cards dealt, ladder lists named Aggro, Midrange or Control | Standard 35% named, 98% right. Explorer 59% named, 95% right (30% named with Pioneer's lists alone). Historic 41% named, 88% right |
| Learning from the player's own AI-named games | 5-11% named. Not pursued |

- Lists age: today's lists named 36% of games from before their period. A game is
  matched against the lists of its own period.
- The source serves only the current and the previous period (about six weeks each),
  so the file has to build up its own history from now on.
- Most unranked opponents play decks no ladder list holds. Rules and the role name are
  what reach them.

## Approaches considered

1. **Open rules only.** MTGOFormatData's archetype rules (MIT), our own rules in the
   same format, and its role lists. Needs nobody's permission. Names a third to a half
   of games, more generically.
2. **Rules plus ladder lists, built centrally (chosen).** One weekly process on the
   maintainer's machine reads untapped.gg's ladder data and the open rules and
   publishes one file. Trackers download that file. Specific names in ranked queues,
   and every Arena constructed format from one source.
3. **Each tracker scrapes for itself** (the earlier plan in this file). Every user's
   machine would hit the source site. Rejected for that reason.

Chosen by the maintainer on 2026-11-27: approach 2, weekly. untapped.gg has no public
API and its terms restrict reuse of its data, so the lists are an optional layer: the
file, the matcher and the table all work with the lists absent, on rules alone.

## Design

### 1. The deck data file

One JSON file, `deck_names.json`, with a schema number, the date built and its
sources. Per format (`standard`, `alchemy`, `explorer`, `historic`, `timeless`, `brawl`):

- **rules**: each a name, whether the colours go in front of it, and conditions on
  cards (all of these, one or more of these, two or more of these, none of these).
- **roles**: Aggro, Control, Midrange, Ramp and the like, each a list of cards typical
  of it, pooled from every format's lists. Used only to say "Azorius Control" when
  nothing more specific fits.
- **makeup**: the cut-offs for telling Aggro, Midrange and Control apart from what the
  cards are (section 4, step 5). In the file so they can be tuned per format without a
  release. `brawl` has roles and this, no rules and no lists.
- **periods**: the source's meta periods (start, end). In each, one entry per deck
  name: the name, how much it is played, its colours, and for each card the share of
  that deck's lists holding it (cards under 5% left out). No win rates, no single lists.

Bo1 and Bo3 ladders of a format are merged into one entry per name. Card names are
stored the way the matcher compares them: lower case, front face only.

The file keeps the newest four periods per format (about six months). Measured size:
Standard, one period, 129 names, about 100 KB of JSON (28 KB compressed), so the whole
file stays near 2 MB.

A hand-kept alias list in the repository maps names that mean the same deck onto one
("Orzhov Aristocrats" to "Orzhov Sacrifice"), applied when the file is built.

### 2. The builder (maintainer's machine, weekly)

`scripts/build_deck_names.py`, run by the maintainer, never by CI and never by a
tracker:

- reads the ladder archetypes and lists for each format through the existing
  `UntappedScraper` code, about 26 requests a run, at least a second apart. That
  class is Standard-only today; the builder passes the other event names to the same
  two endpoints. Checked 2026-11-27, open periods: `Explorer_Ladder` 77 archetypes and
  698 lists, `Historic_Ladder` 76 and 640, `Timeless_Ladder` 32 and 393,
  `Alchemy_Ladder` 26 and 157, each with a `Traditional_` twin. Only Standard was
  measured against real games; a format that fails the builder's check is left out of
  the file, and the tracker then shows what it shows today for it;
- downloads MTGOFormatData's rules and role lists for every format it has (Standard,
  Pioneer, Modern, Legacy, Vintage, Pauper) and adds the repository's own rules from
  `deck_rules/`. Cards are the same cards in every format, so each Arena format gets:
  - **role lists pooled from all of them.** Measured: pooling changes nothing in
    Standard, doubles the games named in Explorer (30% to 59%) at the same accuracy,
    and gives Historic role names it would not have;
  - **rules of its own format first** (Standard for `standard`, Pioneer for
    `explorer`), **then borrowed rules** the builder has vetted. Borrowed rules are
    what name Timeless and Explorer decks at all (below), but some are loose: Vintage's
    "Blue Control" fired on Golgari Midrange lists. The builder runs every borrowed
    rule over the format's ladder lists and keeps it only if the lists it fires on
    belong to few ladder names and its colour word, if it has one, fits them;
- starts from the previously published file, replaces the current period and keeps
  the older ones;
- checks its work before writing: the known-answer test must pass for every format
  with lists (the name right at least 85% of the time at five cards), and the new file
  may not lose more than half of a format's names against the last one. A failed check
  leaves the published file as it was and says why;
- with `--publish`, uploads the file to a Cloudflare R2 bucket served at
  `https://decks.tappstracker.com/deck_names.json`, beside a short note naming the
  sources and MTGOFormatData's licence. A bucket, not the website's repository: a
  2 MB file committed weekly would grow that repository by about 100 MB a year and
  rebuild the site each time. The upload is one request with a token that can write
  to that bucket only, kept on the Mac Studio outside the repository.

The script is part of this repository like every other script, so how the file is
made is open: anyone can read it or run it. It runs on a schedule (launchd) on the
maintainer's Mac Studio; `docs/RELEASING.md` documents the setup. A release build
copies the newest file into the package as the bundled copy (the same guide gains the
step).

### 2a. Setting up the bucket (once)

The address says what it serves, `decks.tappstracker.com`, because the hostname is
what a firewall prompt or a network monitor shows a player, and what the README's
list of connections names.

Steps follow Cloudflare's R2 documentation as read on 2026-11-27; dashboard labels
may have moved since.

1. **Create the bucket.** Cloudflare dashboard, **R2 object storage**, **Create
   bucket**. Name it `tapps-deck-names`, leave the location automatic and the storage
   class Standard.
2. **Give it the address.** Open the bucket, **Settings**, and under **Custom Domains**
   select **Add**. Enter `decks.tappstracker.com`, **Continue**, check the DNS
   record it proposes, **Connect Domain**. The domain must be a zone in the same
   Cloudflare account as the bucket, which `tappstracker.com` is. Leave the bucket's
   `r2.dev` public address off: Cloudflare offers it for non-production traffic only.
3. **Make the upload token.** On the R2 page, under **Account Details**, select
   **Manage** beside **API Tokens**, then **Create Account API token**. Permission:
   **Object Read & Write**, limited to the `tapps-deck-names` bucket. Create it and
   copy the **Access Key ID** and **Secret Access Key**; the secret is shown once.
4. **Store the token on the Mac Studio**, outside any repository, in
   `~/.config/tapps-tracker/deck-names-r2.env` with mode 600:

   ```
   R2_ACCOUNT_ID=<the account id shown on the R2 page>
   R2_ACCESS_KEY_ID=<from step 3>
   R2_SECRET_ACCESS_KEY=<from step 3>
   R2_BUCKET=tapps-deck-names
   ```

   The builder reads this file and uploads through R2's S3-compatible endpoint,
   `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`. Without the file, `--publish`
   stops with a message and the built file stays local.
5. **First upload and check.** Run the builder with `--publish`. It uploads
   `deck_names.json` with `Content-Type: application/json` and a one-hour
   `Cache-Control`, and a `SOURCES.txt` note beside it. Then:

   ```
   curl -sI https://decks.tappstracker.com/deck_names.json
   ```

   should answer 200 with an `ETag`, and the same request with
   `-H 'If-None-Match: <that ETag>'` should answer 304. The tracker's daily request
   depends on that.
6. **Schedule it.** A launchd job on the Mac Studio runs the builder with `--publish`
   once a week. A failed run changes nothing online and writes its reason to a log
   beside the env file.

The token can write to this one bucket and nothing else. If it leaks, delete it under
**API Tokens** and make another; nothing in the app or the repository holds it.

### 3. Getting the file to trackers

A new module on the `paper_prices.py` pattern:

- a daemon thread, started by the launcher after tracking is up, asks for
  `https://decks.tappstracker.com/deck_names.json` at most once a day with the stored
  ETag, and writes a changed file to `<data dir>/deck_names/`. It sends nothing but
  the request. This is the first request the app makes to the project's own site, so
  the README's list of what the app contacts gains a line;
- the file is read with a size cap and a strict check of its shape; a file that fails
  is ignored and the last good one (or the bundled copy) stays in use;
- `MTGA_TRACKER_DECK_NAMES_URL` points a test build elsewhere;
- Settings gets a "Deck naming" card with one switch, default on
  (`settings.json` `deck_names.update`), worded as under "What the player sees". Off
  stops the download only; naming goes on from the copy on disk. Restore defaults puts
  it back on.

Offline and failed downloads are silent and retried the next day.

### 4. The matcher

`deck_names.py`: pure functions, no I/O, the file passed in.

Input: the opponent's nonland card names seen, the format, the game's start time.
Output: a name and where it came from (`list`, `rule`, `role`, `makeup`), or nothing.

- **Cards seen** are every named `game_card_summary` row of the opponent in the game
  (played, and milled, discarded or exiled in view), lands and "Card #N" rows left
  out, each name once. Copies are not counted.
- **Colours seen** are the colour identity of those nonland cards
  (`cards.color_identity`); a card of unknown colour adds none. The measurement used
  the stored `opp_revealed` letters, which include lands; with nonland cards only the
  same 263 games came to 44% named (ranked 75%), so that is what ships.

1. **Under three nonland cards:** nothing.
2. **Lists** of the period holding the game's start time. A deck is a candidate only
   if its colours contain every colour seen. Its score is the share of the seen cards
   it explains, each card weighted by how few decks hold it; a seen card no deck holds
   counts against all. At least three seen cards must be in the deck and the best score
   must reach 50%. Decks within 0.08 of the best are close calls: the one with fewer
   colours not yet seen wins, then the more played one.
   A ladder name that is only colours ("Mardu", "Mono-Red") is not a name. The game
   goes on to steps 3 to 5, and a rule or role name found there takes that list's
   colours, not just the colours seen.
3. **Rules** judged on the seen cards alone: a required card not seen yet fails the
   rule, an excluded card seen fails it. The rule with the most conditions met wins;
   the format's own rules beat borrowed ones on a tie.
4. **Role**: the role whose card list covers the largest share of the seen cards, at
   least 30% and at least two cards, gives "<colours> <role>".
5. **Makeup**, with five or more nonland cards and the format's cut-offs in the file:
   the share of creatures, the share of instants and sorceries and the mean mana value
   of the seen cards give Aggro, Control or Midrange, and "<colours> <role>". As
   measured: Aggro at 50% creatures or more and a mean mana value of 2.3 or less;
   Control at 20% creatures or fewer, or 25% or fewer with 40% instants and sorceries;
   otherwise Midrange. Types and mana values come from the `cards` table; a card
   missing either is left out of that share.

**Brawl** uses steps 4 and 5 only (no lists, and no rules: a rule's signature cards
mean little in a 100-card singleton deck), with the commander's colour identity as the colours (as the
colour name does today). Neither step was measured on Brawl: the history used holds
one Brawl game. Its makeup cut-offs cannot be the Standard ones (a higher curve). The
builder sets them from the Brawl ladder lists if their archetypes carry a role, and
otherwise Brawl ships with cut-offs marked provisional in the file.

Step 2 exactly, as measured. `share[deck][card]` is the part of the deck's lists
holding the card in the main deck, each list weighted by its matches played (at least
1). A deck's colours are the colour identity of its nonland cards with a share of 25%
or more, or the colours its name states when no such card has a known colour.

```python
def match(seen, colours_seen, decks, floor=0.5, min_hits=3, margin=0.08):
    # holders[card]: how many decks hold the card at a share of 10% or more
    idf = {c: math.log((len(decks) + 1) / (holders.get(c, 0) + 1)) + 0.1 for c in seen}
    ranked = []
    for deck in decks:
        if colours_seen and deck.colours is not None and not colours_seen <= deck.colours:
            continue
        hit = [c for c in seen if deck.share.get(c, 0) >= 0.05]
        if len(hit) < min_hits:
            continue
        score = sum(idf[c] * min(1.0, deck.share[c] * 1.5) for c in hit) / sum(idf.values())
        unseen = len(deck.colours - colours_seen) if deck.colours and colours_seen else 0
        ranked.append((score, -unseen, deck.played, deck.name))
    if not ranked or max(ranked)[0] < floor:
        return None
    best = max(ranked)[0]
    return max((r for r in ranked if best - r[0] <= margin), key=lambda r: (r[1], r[2]))[3]
```

Dividing by every seen card's weight is what makes a card no deck holds count against
all of them. The builder's known-answer test deals cards from lists, so it cannot
show what happens on decks outside them; the plan's first task is to run the finished
matcher over a real history and compare with the table above.

The numbers in steps 1 to 4 are the ones measured, but for the two-card minimum in step 4,
added after its test: with one card allowed, three cards seen gave the right role only
78% of the time. The builder repeats that test (dealing cards from ladder lists whose
own name ends in a role word) and writes a format's roles only if the role is right at
least 80% of the time at five cards; without roles the step does nothing. It tunes
and tests the makeup cut-offs the same way and writes a format's only if they are
right at least 75% of the time at five cards. The plan may add the share of removal
and counterspells (`removal_classifier.py`) if that lifts Midrange.

### 5. Storing names

Migration 40 adds three nullable columns to `participants`: `deck_match` (the name),
`deck_match_source` (`list` / `rule` / `role` / `makeup`) and `deck_match_period`. Like the AI
name, a matched name is stored, not recomputed on every read.

- **At game end**, after the game's card rows are saved, the tracker matches and
  writes the opponent's row. A failure is reported and never costs the game.
- **Bo3:** the evidence is every game of the match so far, and the result is written
  to the opponent's row of each of them, so a match has one name.
- **Older games:** a background pass after "Now ready to track" fills rows that have
  no match yet, newest first, in batches under the existing write lock.
- **A new file:** games of the file's current period whose name did not come from a
  list are matched again. Nothing else is revisited.
- The dashboard's cache fingerprint counts `deck_match`, as it counts `deck_archetype`.
- Reset empties the columns with the games; backups carry them with `participants`.

### 6. Which name is shown

One function (and one SQL expression for grouping) decides, used by every reader:

1. a `list` or `rule` name;
2. the AI name;
3. a `role` or `makeup` name;
4. the colour name.

In Brawl the commander stays where it is shown today and the deck type is shown with
it.

Fixed names come first so a deck reads the same in every game and the table adds up.
The AI name still fills in where lists and rules have nothing. Game Detail says where
the name came from and, when the AI name differs from the one shown, shows it too.

Two limits are accepted in this version:

- A rule or role name takes its colours from the cards seen, so a two-colour deck that
  showed one colour is stored as "Mono-Red Prowess" in that game and "Izzet Prowess"
  in another. List names do not have this problem; their colours belong to the name.
- AI names stay as they are: one per game, free text, not passed through the alias
  list. A Bo3 the matcher cannot name may carry a different AI name in each game.
- Colours are colour identity, so a mono-red deck with one two-part card whose other
  half is black reads as Rakdos unless a ladder list names it. A rule of our own in
  `deck_rules/` with a fixed name ("Mono-Red Fling") is the way to pin such a deck.

### 7. Live naming

`/api/live` and `/api/overlay` name the opponent during a game from the cards seen so
far: commander (Brawl, as now), then the matcher's `list` or `rule` name, then
`_archetype_guess`, then the matcher's `role` or `makeup` name, then colours. The parsed file is
held in memory; the result is part of the existing memo, so it is recomputed only when
the cards seen change.

### 8. The Matchups table

- `_matchup_rows` groups by the shown name (section 6) and adds, per row, wins and
  losses in game 1 and in games 2-3 of Bo3 matches. Games with only a colour name fall
  in one "Not named" row. Brawl and limited games are left out.
- The deck page gets a Matchups section from the same query filtered to the deck.
- The Overview gets a Matchups section with a nav entry; rows open to the player's
  decks.
- Columns sort; default is most games first. Paged like the Decks table.

### 8a. The Opponents section (decided and built 2026-11-28)

Replaces the Overview's Matchups section from section 8 and its separate Opponents
section. The query in section 8 stays.

**Why.** The first build showed the matchup data as a plain table. One opponent deck
could not be held in view, the player's decks under it were fixed sub-rows that did
not sort, and Matchups sat four sidebar entries away from Opponents although both
answer "what do I play against, and how do I do". The grid of the player's decks
against opponent decks is the part no plain table gives, so it is the first thing
the section shows.

**Approaches considered.** (A) One Opponents section on the Overview with the decks,
colours and people as views of it. (B) The same content on a page of its own, with
the Overview keeping three tiles and a link. (C) A grid of the player's decks against
opponent decks. Chosen: A and C together. B was left out: the player wants it on the
Overview. For putting A and C together: a Grid tab beside a Decks tab hides the grid
behind a click and repeats the same rows; a grid above a list shows every deck twice.
Chosen: the grid is the deck table. The list's columns were the grid's "All your
decks" column plus extras.

**What the player sees.** One section, "Opponents", directly after Decks, and one
sidebar entry for it (no Matchups entry).

- **Tiles** on top: Most faced, Best matchup, Toughest matchup. Best and Toughest
  need 8 decided games (the Best Deck floor); a tile with no deck is left out. A tile
  opens its deck.
- **Three views**, one segmented control, the choice remembered
  (`tapps.overview.opponentsView`, default Decks):
  - **Decks:** the grid. A row per opponent deck with its colour pips, where the name
    came from (Meta list / Archetype / Deck type / Deck AI) and a bar for how often it
    is faced. Then "All your decks", then the player's most played decks (up to
    seven) as columns. A cell shows win rate over W-L on a red-to-green tint whose
    strength grows with the games behind it, full at 5; under 5 the rate is in
    brackets; no games is a dot. Every column sorts; a deck's column sorts by games
    with that deck. Search by opponent deck. 12 rows a page. The opponent deck column
    stays put when the table scrolls sideways. "Not named" stays last and does not
    open.
  - **Colors:** the same grid with opponent colour combinations as rows (today's
    Opponent Color Meta table gains the deck columns). A colour's name still links to
    All Games for those colours. Rows do not open.
  - **People:** today's Most-faced opponents table with its All opponents link.
- **Focus.** Clicking an opponent deck (its row, a tile, a cell) replaces the views
  with that deck, under a "← All opponent decks" link and a "vs <name> ✕" chip:
  - its record, and tiles for On the play, On the draw, Game 1 and Games 2–3 (the last
    two only with Bo3 games; under 5 games faint and bracketed);
  - **Your decks against it**, every column sortable;
  - **What they played against you**: the 12 nonland cards that deck played in the
    most games, each with "N of M games"; shown from 3 games up;
  - **Latest games**: the last 8, each linking to its game page.
  The focused deck is not part of the address.
- **Deck page.** One deck makes no grid: its Matchups section is a list with the same
  pips, name tag, faced bar and win/loss bar, and the same focus scoped to that deck
  (no "Your decks" table). Vs Opponent Colors moves to sit directly after it, in the
  page and in its sidebar.

Win rates are always printed; colour and bars only repeat them. Both themes.

**Data.**

- Snapshot and deck payloads gain `matchup_decks`: per shown name, `colors` and
  `source`. Colours come from the name when it states them ("Azorius Control",
  "Mono-Red Aggro", "5c Legends"); otherwise each colour seen in at least half of
  that name's games in view that showed any colour, or the single most seen colour
  when none reaches half.
- The snapshot gains `opponent_color_decks`: the Opponent Color Meta counts split by
  the player's deck. `opponent_colors` and `matchups` are unchanged; both grids are
  built from the rows in the browser.
- New read `GET /api/matchup?opponent_deck=<name>` with the page's filters (and the
  deck on the deck page): record, play/draw and Bo3 splits, the card list and the
  latest games, over the same games as `_matchup_rows`. Set-based, no parameter per
  game, cached like other pages; never migrates.

**Not in this.** A page of its own; Brawl; win rates per opponent card; a focus view
for a colour; the sideboard guide, which will build on the focus view.

**Left to the plan.** Component split, the endpoint's exact shape, narrow-width rules.

### 8b. Two-part names, grouping, Deck AI's vocabulary and names the player sets (decided and built 2026-11-29)

**Why.** On one real history 1,071 named constructed games carried 287 names. Deck AI
gave 160 of them (97 used once); rules gave 93, because the colours seen in each game
go in front of one rule's name; ladder lists 62. Lists cannot fix it: of 263 matches
since lists exist, 110 showed too few cards or cards no ladder list holds. And a name
read from five cards is sometimes wrong, with no way to correct it.

**Approaches considered.** A stricter or looser list threshold (75% names fewer games
than today's 50%; 40% adds 16 of 263; 30% adds wrong names); a second list source
(little added, other names for the same decks); grouping what is shown and a fixed
vocabulary for new AI names; letting the player correct names. Chosen: the last two.

**1. A name is colours and a type.** "Mono-Red Aggro", "Azorius Flash", "Jeskai
Artifacts", "Naya World War Hulk" (the type may be several words).

- `deck_names.split_name(name, source=None) -> (colour_word or None, type)`. Colour
  words: every label `colors.color_combo_label` gives for one to three colours,
  "Mono X" written with a space, `4c`, `5c`, `4-Color`, `5-Color`, `Four-Color`,
  `Five-Color`, `Colorless`, `No-Color`. The named four-colour words (Dune, Glint,
  Glint-Eye, Ink, Ink-Treader, Witch, Yore) count only when `source` is `list`.
- The matcher never returns a name without a colour word: a rule or list name that has
  none ("Lifegain", "Walkers") gets the colour word of the match's colours in front.
  Names already stored without one are corrected once by a background pass after
  launch (a maintenance watermark, never a blocking migration); names from `user` are
  never touched.
- **Types** for a format (`deck_names.deck_types(deck_file, pool)`): the type parts of
  its newest period's list names (most played first), then of its rule names, then
  the six roles Aggro, Midrange, Control, Ramp, Combo, Tempo; each once, in that order.

**2. The grid groups by archetype.** `matchup_decks` entries gain `type` and `group`.
`group` is the type alone, except for the six roles, which keep their colours
("Azorius Control" stays; "Mono-White Lifegain" and "Orzhov Lifegain" are both
"Lifegain"). The Decks grid and the deck page's Matchups list show one row per group,
with the pips of the group's most-faced name. A switch beside the search box,
"Group: Archetype | Exact name" (`tapps.overview.opponentsGrouping`, default Archetype),
shows the exact names instead. A payload without `group` falls back to exact names.
The focus view of a group covers all its names: `GET /api/matchup` takes
`opponent_deck` more than once. Under the header it lists "Names in this group", each
with its games. Tiles use the groups in view.

**3. Deck AI answers from a vocabulary.** The prompt asks for "<colour word> <type>".
The colour word must name colours among the seen cards (`fits_seen_colors` stays). The
type is one of the format's types when one fits (the prompt lists at most 40, most
played first), otherwise one of the six roles. A reply in that shape with another type
is kept. Still one request per game and no new retry. Stored AI names are not changed.

**4. Names the player sets.** Two actions, sharing one editor (five colour toggles set
to the colours shown, the colour word worked out from them; a type box that accepts
any text up to 30 characters, with suggestions that narrow as the player types: the
format's types, then types the player has used; a "Use '<text>'" suggestion for a new
type; "Show all"; a line "Will read: <name>").

- **Change (one match).** On the game page, in the Opponent Deck Type box, for
  constructed games. Saves the name on every opponent row of the match with source
  `user`. A `user` name is shown before every other, and the matcher and re-naming
  passes never overwrite it. "Use the automatic name again" clears it and the match is
  named again as if new. `POST /api/game/deck-name` `{game_id, colors, type}` or
  `{game_id, reset: true}`; local origin and JSON only, like the other POSTs; 409 when
  the database has no deck-name columns yet.
- **Rename (a name, everywhere).** In the Opponents focus view: beside the name when
  the group holds one name, and beside each entry of "Names in this group" otherwise.
  It is a standing rule, not a rewrite: table `deck_name_renames` (`from_name` unique
  without regard to case, `to_name`, `created_at`; migration 41). Wherever a stored
  opponent deck name is shown, a name whose source is not `user` and that matches a
  rule's `from_name` is shown as its `to_name`, with source `renamed`. One lookup, no
  chains: creating B→C repoints an existing A→B to A→C, and a rule onto itself is
  refused. New matches follow the rule because it is applied when shown. Removing the
  rule shows the automatic names again; nothing stored is lost. The dialog says how
  many games carry the name now. `GET /api/deck-renames`, `POST /api/deck-renames`
  `{from, colors, type}`, `POST /api/deck-renames/remove` `{from}`. Settings → Deck
  naming lists the rules, each with Remove. With no rules, every query and payload is
  exactly as before.
- Names in an in-progress game (scoreboard, overlay, Stream Kit) follow rename rules
  too, without a query per poll.
- The table is carried by backups, merged by `from_name` (the local rule wins), and
  emptied by Reset tracker data.
- `GET /api/deck-types?format=<raw format>` gives the editor's suggestions.
- Source labels: `user` reads "Yours" in the grid and "Named by you" on the game
  page; `renamed` reads "Renamed" and "Renamed from <automatic name>".

**Not in this.** Brawl names; renaming by ticking several games; sending corrections
anywhere; changing AI names already stored.

### 9. Credits

The Settings switch's note and the README name the sources: ladder data from
untapped.gg, archetype rules from MTGOFormatData (MIT).

## Other sources

A second source of Arena ladder lists was measured on 2026-11-27 and left out. It
names decks by colours only, so its lists have to borrow a name from the ladder lists
or the rules. On 263 measured games it added a name to 12 (5%), nearly all the others
being games the ladder lists already name, and it costs about 200 requests per queue
against two for the ladder source.

## Constraints

- Nothing here may block live tracking, game end or launch (AGENTS.md invariants).
  Downloads and the history pass run on daemon threads.
- The dashboard never migrates: readers use the new columns only when they exist.
- No SQL statement binds one parameter per game (`_in_chunks`).
- The AI call's rules are unchanged.
- `CHANGELOG.md`, `AGENTS.md`, the README and `docs/plans/INDEX.md` are updated with
  the work. Tests never download.

## Testing

- Matcher: a small made-up file. Exact evidence names the deck; an off-colour card
  rules a deck out; two close decks resolve by colours then play; two cards seen names
  nothing; rule conditions of each kind; the role step with and without roles.
- Fixtures are made up: no payload or list from the ladder source is committed. The
  known-answer check on real lists runs only in the builder, on the maintainer's
  machine; tests run the same check on a made-up file.
- Builder: made-up payloads in the source's shape; a broken payload leaves the old file.
- Download: a local file URL; malformed, oversized and unchanged (304) responses.
- Storage: migration 40, game-end write, Bo3 sharing one name, the history pass, the
  re-match on a new file, reset and backup.
- Dashboard: `_matchup_rows` against hand-counted games; `scripts/dashboard_payloads.py`
  shows only the expected name and matchup changes.
- UI: vitest for the table (faint low samples, the Bo3 columns, the "Not named" row).

## Left to the plan

- The file's exact field names and the strict reader.
- The upload code for `--publish` (R2's S3-compatible API, with a signing helper or a
  small dependency used only by the script), and the launchd job's file.
- When the feature ships, section 2a moves to a reference guide (`docs/RELEASING.md`
  or a guide of its own).
- How a match's format maps to the file's format key (through `format_normalizer.py`).
- Where the Settings switch sits, and the table's exact columns on narrow widths.
- Whether the first release ships any rules of our own in `deck_rules/`.

## Later

- The candidate-list panel from the earlier plan (which list, cards that fit, cards
  that do not), and sideboard-aware Bo3 matching.
- Skipping the AI call when a list already names the deck.
- Filtering All Games by opponent deck.
- More list sources (see Other sources).

## As built

Where the code differs from the design above:

- **Local start times.** The tracker stores a game's start as local time with no
  zone. `deck_names_games.game_start` gives it this machine's zone before it is
  compared with the file's periods (in UTC), so a game near a period change lands in
  the right period.
- **A stored name is never weakened.** Section 5 kept a stored name; the build also
  never replaces one with a weaker result (`list` > `rule` > `role` > `makeup` >
  `none`). When a later game of a Bo3 gives less, the stronger name stays on every
  game of the match.
- **Games stay untried while the file lacks their format.** A match whose pool the
  file has no data for is left NULL, not `none`, so the history pass names it at the
  first launch after a file with that pool arrives (the re-match a download starts
  names only each format's open period). Matches with no pool at all are left out in
  SQL.
- **A newer file at launch names the open period again.** Not only a download starts
  the re-match: at launch, once the history pass is done, its thread re-matches when
  the file in use has a newer `built` date than the one the last completed re-match
  used (an app update with a newer bundled file). That date is kept in
  `maintenance_state` (`deck_names_rematch`); a stopped re-match does not record it,
  and the first launch with deck names records it without a re-match.
- **One bad match never stops a pass.** Each match of a batch is named inside a
  savepoint. A match whose naming raises loses only its own writes, is reported once
  on stderr and has its untried opponent rows marked `none`, so no launch reads it
  again; the batch goes on.
- **Batches of 50.** The history pass and the re-match name 50 matches per
  transaction under `game_derived.WRITE_LOCK`; a batch held it about 40 ms on a warm
  1,300-game copy (200 held it 150-170 ms). Both stop with the tracker.
- **The download thread is the tracker's.** It starts after "Now ready to track"
  beside the history pass (`tracker_analytics._start_deck_name_work`), not from the
  launcher, so the console tracker downloads too.
- **The Bo3 split uses the stored game number.** Game 1 and Games 2–3 count
  `games.game_number` (1, above 1) in best-of-three matches, so a filter that leaves
  out game 1 never makes game 2 the first. Low-sample win rates are under five
  decided games.
- **The builder holds a format back instead of refusing.** A format whose new period
  is not computed yet, is empty, is a new period (one the previous file does not hold)
  with under half the previous names, or scores under 85% on the known-answer test
  keeps the previous file's periods, and the build goes on. The whole build is refused
  only when no format other than Brawl has a new period with decks, a format's same
  period loses over half its names (the source broke), over 5% of a format's lists
  fail to decode or of its card entries have no name, or, with no previous periods,
  unnamed "Archetype N" lists hold over half the play. Brawl's own lists failing those
  checks only leaves them out (Brawl takes the provisional cut-offs). Before writing
  or uploading, the script reads the new file with the tracker's own reader, size cap
  included, and refuses the build if it would be refused.
- **The not-ready retry.** An event the source has not computed yet (an empty
  answer) is asked twice more, 5 seconds apart, then skipped and reported.
- **The ended period.** When the starting file lacks the period that just ended (a
  first run, or the week a period changes), the builder reads it too: 46 ladder
  requests instead of 26. A bad ended period is left out; it never refuses the build.
- **Brawl's cut-offs.** Brawl gets cut-offs tuned on its own ladder lists when their
  names carry a role and the tuning passes 75%; otherwise a copy marked provisional
  of this run's Historic cut-offs, else Standard's, else another format's, else the
  starting values. The first file's Brawl block is provisional.
- **First build.** 2026-11-27: 633 KB, two periods a format, known answer right 94%
  (Standard, Alchemy), 90% (Explorer, Timeless) and 87% (Historic). On one history
  (268 Standard games since 2026-09-29) 43% were named by lists (75% in ranked, 34% in
  unranked Play) and 71% in all.

Section 8a, built 2026-11-28 ([plan](opponents_section_plan.md)), differs from its text
here:

- **No Toughest at the Best rate.** The Toughest matchup tile is left out when its win
  rate equals Best's. The tiles read only decks that open, so "Not named" is never Most
  faced.
- **Colours from the name.** A name states its colours only in its first word: a one-,
  two- or three-colour name ("Azorius", "Mono-Red", "Mono Red") or "5c". The
  four-colour words (Dune, Glint, Ink, Witch, Yore) are not read as colours: they start
  ordinary deck names ("Dune Chanter Ramp"). For colours seen, a tie for most seen goes
  to the first in WUBRG, and the colours are "C" only when nothing but colourless cards
  was seen. The name's tag is
  the source most of its games gave, a tie to the stronger.
- **The count line.** Under each grid a line counts its named rows and its games
  ("Not named" adds games, not a row), beside a 0-100% legend and a note on the tint and brackets.
- **The Faced bar** is scaled to the most-faced named deck ("Not named" would flatten
  every other bar), and the grid prints each row's share of the games beside it.
- **Search** is on the Decks view only; colour rows never open.
- **The focus view** hides the tiles and views without unmounting them, so the grid
  keeps its sort, page and search. It closes when the filters leave its deck out or the
  read answers 404. Under 3 games the card list says when it will show; from 3 games
  with no nonland card played it says none were seen. A card's names ("Opt",
  "Opt (Instant)") count once a game.
- **The endpoint.** `GET /api/matchup` answers 400 without `opponent_deck` and 404 when
  the exact name has no constructed games in view (a name of only spaces is a 404 too).
  It goes through the response cache like the other pages.
- **The deck page's list** has 10 lines a page (the Overview grid 12) and keeps its Game
  1 and Games 2–3 columns when the rows hold Bo3 games.
- **Two colour tallies.** On the Overview `_opponent_color_tallies` runs twice, both on
  the request's thread: once grouped by the player's deck (feeding `opponent_colors`
  and `opponent_color_decks`) and once by name and source (`matchup_decks`). While
  stored `game_derived` rows are still being filled, the games without one are computed
  in both passes. With the two new lists the Overview's build is 7% slower: 1.99 s to
  2.13 s for a direct, uncached build in a script on a 37,856-game copy with stored rows
  current (best of 3). Compare that only with itself, not with the Scaling row's figure in
  the plans index. `matchup_detail` took 0.14-0.16 s over the whole history.
- **Narrow widths.** Below 700 px the grid's name tag drops under the name to keep the
  fixed column narrow; the focus view's two columns stack under 900 px of section width.

Section 8b, built 2026-11-29 ([plan](deck_name_editing_plan.md)), differs from its text
here:

- **No colours known, no colour word.** The matcher puts the colour word of the match's
  colours in front of a name that has none, but when no seen card has a known colour the
  name stays bare: a missing colour identity does not prove a card colourless. A list
  name takes its list deck's colours, or the colours seen when the deck has none.
- **Four colours read "4c".** Outside the ladder lists four colours are written "4c"
  (they read "Dune", "Yore" and so on before), so `split_name` and the names agree. The
  one-time pass (`deck_names_colour_words.add_colour_words`, watermark
  `maintenance_state` `deck_names_colour_words`, run by `launch_work` after the history
  pass) also turns a leading named four-colour word the matcher gave into "4c". It reads
  only the matcher's own sources (`list`, `rule`, `role`, `makeup`), Brawl included.
- **Groups.** A role group writes its colour word one way ("Mono Red Aggro" and
  "Mono-Red Aggro" are one group, "Mono-Red Aggro"); a name with no type part
  ("Mardu") is its own group; groups that differ only in case take the spelling of the
  most-faced name. A row holding one name is labelled by that name ("Orzhov Lifegain"),
  a row of several by the group ("Lifegain"). Its source tag shows only when every name
  in it has the same source. The switch is hidden when the payload has no groups (an
  older tracker), and the Overview and the deck page share its setting.
- **The group's focus view.** `GET /api/matchup` answers 404 only when none of the
  names asked for has games in view. The body's `opponent_deck` is the first name asked
  for, `colors` and `source` are the most-played name's, and a new `names` list gives
  each name found with its games, most games first.
- **Deck AI's list.** The prompt lists at most 40 of the format's types with the six
  roles left out of it, then the roles as the fallback line. Its colour guide gives "4c",
  "5c" and "Colorless" instead of the named four-colour words. The types come from the
  deck-names file on the Deck AI thread (`tracker_analytics._deck_ai_types`).
- **One name without regard to case.** Rule keys fold ASCII letters only, as SQLite's
  NOCASE does, so Python and SQL pick the same rule. A name the player sets, or a
  rule's new name, takes the spelling of an existing name that differs only in case: a
  rule's name first, then a stored name, then a Deck AI name.
- **No chains, both ways.** Besides repointing A→B when B→C is made, making A→B while
  B→C exists stores A→C, making A→B while B→A exists removes B→A, and a rule left
  pointing at its own name is dropped. In a backup merge an incoming rule on a name this
  database already renames, or one that would loop back, is skipped.
- **Use the automatic name again** names the match at once with the deck-names file in
  use; with no file the match is left untried for the next history pass. A `user` name
  ranks above every matcher source, so a later game of the match gets it too, and the
  re-match on a new file skips a match that holds one.
- **The editor's data.** `GET /api/deck-renames` answers 200 with `ready: false` on a
  database without the table (the writes answer 409), carries `used_types` (the types of
  the player's names, one use a game, and of the rules' names, most used first), and with
  `?name=` the count the Rename dialog shows. That count, and each rule's count in
  Settings, leaves out games the player named. `/api/deck-types` gives `[]` for no format
  or one with no deck pool and the six roles when no file can be read; it reads no
  database. A type is refused when it holds a character that does not print, and runs of
  spaces inside it are kept as one.
- **Change** answers 400 for a Brawl or Limited game and 404 for an unknown game or one
  with no opponent row. The button sits under the card's source lines, and the editor
  opens as a full-width card under the game page's other cards.
- **Rename** shows only when the payload has groups (a tracker with this build), and
  never beside a name whose source is `user` (a rule does not rename it). Its
  type suggestions are those of the page's Format filter, else Standard's. After a
  rename the page reads its data again and opens the row holding the new name.
- **Live names** follow the rules but keep the file's source, which the scoreboard, the
  overlay and the Stream Kit order names by. The rules are kept in memory per database:
  a rule made through this dashboard shows at once, one made elsewhere (a restore)
  within 60 seconds (`deck_name_edits.RENAMES_MEMO_SECONDS`). Replays apply the rules too.
- **Cost.** With no rules the SQL never mentions the rules table and the fingerprint is
  unchanged. With rules, each opponent row costs one indexed lookup where the shown name
  is read. Timed 2026-11-29 on a 13,520-game copy (`build_scaled_db.py --factor 10`),
  each build cold in a fresh process, three runs: the Overview (`snapshot_body`) took
  0.54-0.57 s with no rules and 0.55-0.56 s with 10 rules covering the ten most common
  names (2,700 of 13,520 opponent rows); `matchup_detail` for the most-faced deck
  0.050-0.054 s and 0.058-0.061 s. Nothing was changed for it.
- **Lifedrain is Lifegain.** `deck_names.TYPE_ALIASES` names types that are another
  type under another name; list and rule names are read through it, Deck AI's replies
  are stored through it, and a launch pass (`deck_names_aliases`) writes over the names
  stored before it, in every period (the re-match on a newer file reaches only the open
  period, and the bundled file's "Orzhov Lifedrain" lists were in an ended one). The
  bundled file is unchanged: it is read through the alias. Names the player set are
  never touched.
