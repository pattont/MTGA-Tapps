# Buy on Paper

**Buy on Paper** prices an Arena deck in paper and opens it in a store's cart
or deck builder. The button sits beside the Arena export on three screens:

- **Deck Finder**: in the selected deck's title row, next to Export to Arena.
- **Deck Manager**: in a saved deck's dialog header, next to Copy deck list.
- **Deck page**: at the top right, after Share and Copy Arena Deck.
  It uses the newest submitted decklist, including a Brawl commander.

The dialog works like Moxfield's Buy dialog, without selling or a paper
collection. Pick a store from the list on the left, untick any card or board
you already own, and the total updates as you go. The tracker doesn't record what you own or buy.

A store only ever shows its own prices. Where a store has no price for a card,
the dialog shows a dash rather than another store's price, which would be
wrong for that store. The **Store** list is the only store picker: it lists the
stores alphabetically with each one's total for the current selection, and
clicking a row switches stores. A store we have no way to price shows
**Coming soon** and can't be chosen (none is listed now). TCGplayer is the default. When the store changes, each card's new price fades
in one row after another and the total counts to its new value. While a list
loads, prices shimmer.

Each store row says how old its prices are, all the time (`ui/src/priceDates.ts`):
"Updated today", "Updated yesterday" or the date, amber from two calendar days
old, with the store's own date on hover. Card Kingdom's and Mana Pool's date is
the one in their list (`as_of`); TCGplayer's is when Scryfall was last asked,
which updates its prices daily. A list over a day old still answers while a
newer one downloads (`stale`, `refreshing`); the row reads "updating…" and the
dialog keeps asking until the newer list is in.

| Store | Prices |
| --- | --- |
| Card Kingdom | Card Kingdom's published price list |
| Mana Pool | Mana Pool's published price list |
| TCGplayer | Scryfall's TCGplayer market price |

## Store price lists

Card Kingdom (`api.cardkingdom.com/api/v2/pricelist`, about 70 MB) and Mana
Pool (`manapool.com/api/v1/prices/singles`, about 50 MB) publish their whole
singles lists as public JSON. That's too large to fetch in the browser each
time, and Mana Pool's list doesn't allow cross-origin reads.

Instead, `src/mtga_tracker/paper_prices.py` downloads each list on a background
thread when the dialog first asks for it, at most once a day. Card Kingdom
updates its list hourly and allows a download up to once an hour; a day is
plenty for an estimate. It stream-parses
the list with ijson and keeps each card's cheapest copy. In-stock copies come
first, then the lowest price across finishes. Card Kingdom's `price_retail` is
its near-mint price, so a printing counts as in stock only when it has
near-mint copies (`condition_values.nm_qty`), not when only played copies are
left. Mana Pool's price is its cheapest listing in any condition. Not-tournament-legal
printings (Collectors' Edition, World Championship decks, 30th Anniversary,
oversized and art cards) are skipped. The result, about 8 MB, is saved as
`<data dir>/paper_prices/<store>.json`.

`GET /api/paper-prices?vendor=cardkingdom&name=…` answers in one of three ways:

- **`ready`** with the matched entries. A list older than a day still answers
  while it refreshes.
- **`loading`** (202) while the first download runs. The dialog polls.
- **`error`** (502). A failed download is retried after ten minutes at the
  earliest.

Names match on the full name or any face, because Card Kingdom names
double-faced cards by their front face.

The folder stays small: one index per store (about 8 MB each, about 16 MB
together). While a refresh runs, the folder also holds that store's download,
capped at 250 MB; today's lists are 50–70 MB. Each refresh replaces its
store's index in place. It also deletes that store's half-written files from
an interrupted run and anything that isn't a current index, so nothing builds
up over time.

## Turning it off

**Settings → Buy on Paper**, right after In-game overlay, says where each
store's prices come from, explains the downloads and has an on/off switch. The switch is saved in
`settings.json` as `buy_on_paper.enabled` and is on by default. Turning it
off does four things:

- **Hides the button** on all three screens at once (`ui/src/buyOnPaperSetting.ts`
  reads `GET /api/paper-prices/status` once per page load).
- **Stops downloads:** any download in progress stops at its next chunk and
  keeps nothing, and lookups answer `403 disabled`.
- **Deletes the price folder.**
- **Clears the dialog's Scryfall price cache** from browser storage.

`POST /api/settings/buy-on-paper {enabled}` makes the change. A download
started before the switch was turned off can't save its result afterwards,
because the save checks the switch under the same lock that turning it off
takes.

## Dialog details

In the dialog, a card the chosen store doesn't list is tagged "Not listed at
<store>", shows a dash, and is left out of the total; the summary counts it.
A card the store lists but has sold out is tagged "Sold out" and priced at its
listing. If a store's list can't be loaded, the dialog shows dashes and offers
**Try again**.

In the store list, a total that leaves cards out says how many ("3 missing").
"Lowest" goes only to a store that prices every selected card, so a partial
total never wins on missing cards.

## TCGplayer prices (Scryfall)

TCGplayer prices come from Scryfall in the browser, the same dependency the card
art and mana-cost lookups use. Scryfall also decides which cards have no paper
printing. `ui/src/cardPrices.ts` makes two passes:

1. One `/cards/collection` request per 75 names shows which cards exist and
   gives a first price from Scryfall's default printing.
2. Searches of up to 20 cards each, such as
   `(!"Opt" or !"Negate") game:paper lang:en -is:oversized -set_type:memorabilia`
   sorted by `usd`, find each card's cheapest English paper printing. That
   printing's price replaces the first one. Basic lands get their own search,
   because their hundreds of printings would push pricier cards onto later
   result pages.

A 60-card deck takes about four requests. Scryfall limits search and
collection requests to 2 per second, and a 429 locks the caller out. Its 429
has no CORS header, so the browser reports it as a network error.
`ui/src/scryfallQueue.ts` spaces these requests, and after any failure it
pauses Scryfall calls for a minute. The dialog then keeps the first-pass
prices and offers **Try again**. Settled results are cached in localStorage
for 24 hours, the interval at which Scryfall updates prices.

Scryfall's `usd` prices are TCGplayer market prices. Cards are shown as follows:

- **Arena-only cards** (no paper printing) are labeled and left out of the cart.
- **Rebalanced `A-` cards** map to the paper original, which has the original
  card text.
- **Cards that exist only as foil promos** get that printing's price.

## Stores

`ui/src/paperVendors.ts` holds one entry per store. These formats match what
EDHREC and Cube Cobra send today:

| Store | How the list gets there | Affiliate parameter |
| --- | --- | --- |
| TCGplayer | `www.tcgplayer.com/massentry?productline=Magic&c=` with entries joined by `\|\|`. With set codes on, each entry reads `qty Name [SET] number`. Mass Entry opens with the list filled in, and one Add to Cart click puts it all in the cart; the page has no parameter that adds to the cart by itself. | Impact tracking link with the Mass Entry URL as `u` and `subId1=tappstracker` |
| Card Kingdom | `cardkingdom.com/builder?c=`, one card per line, lines joined by CRLF (`%0D%0A`, which their builder requires) and spaces as `%20`, as in their partner instructions | `partner`, `partner_args=tappstracker` and the `utm_` fields (in-house program) |
| Mana Pool | `manapool.com/add-deck?deck=`, the list as UTF-8, URL-safe base64 (`-` and `_` for `+` and `/`, no `=` padding), per Mana Pool's affiliate instructions. They also accept `qty Name [SET] number`; we don't send it, because the printing we know is TCGplayer's and Mana Pool's cart could then cost more than its total here. | `ref`, set to `tappstracker` |
| StarCityGames | Not listed. Kept for later, commented out: copy the list and open the deck builder for pasting | none found |

StarCityGames publishes no prices, documents no way to prefill its deck
builder and has not answered about affiliate links, so its entry is commented
out of `PAPER_VENDORS` in `paperVendors.ts` (uncommented, it lists as `comingSoon`).
To turn it on, find a price source that is that store's own (never another
store's), give it a `priceSource`, and remove `comingSoon`. Double-faced and split cards are sent by their front face name.

## Turning on affiliate links

Fill in `AFFILIATE` in `ui/src/paperVendors.ts`. An empty value sends a plain
link. A store whose code is set gets the tracked link. While any store's code
is set, the dialog's footer shows one disclosure (`affiliateDisclosure()`)
that names every listed store with a code set: "Tapps Tracker is an affiliate of
Card Kingdom, Mana Pool and TCGplayer. Buying through any of them earns a small
commission at no cost to you, which helps pay for Tapps Tracker's development."

- **TCGplayer**: approved through Impact. The tracking link
  `https://partner.tcgplayer.com/c/7992527/1780961/21018` is set; the Mass
  Entry URL rides along as `u` (encoded once more, so names with `&` or `,`
  survive Impact decoding it), and Impact redirects there with its click id
  added. See the
  [affiliate docs](https://docs.tcgplayer.com/docs/tcgplayer-affiliate-program).
- **Card Kingdom**: approved (in-house program, no public signup page). The
  partner code `tappstracker` is set and sent as `partner`; `partner_args` is
  free-form, and we send `tappstracker`.
- **Mana Pool**: approved. The referral code `tappstracker` is set and sent as
  `ref`. Apply for others at [affiliates.manapool.com](https://affiliates.manapool.com).

The affiliate code is in the page source, so anyone running a build can see it.
That's normal for affiliate links.
