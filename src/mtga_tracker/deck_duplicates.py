"""On-demand list comparisons from current saved revisions or the last Arena read."""

from collections import Counter, defaultdict
from itertools import groupby

from . import deck_manager as dm

# Each list has at most one suggestion per category. Large collections with
# many copies of a single list must not produce a quadratic response.
MAIN = ("Deck", "Commander", "Companion")


def _saved(conn):
    if not conn:
        return
    rows = conn.execute(
        """SELECT d.id, d.name, r.id, c.section, c.name, c.quantity
           FROM managed_decks d JOIN managed_deck_revisions r ON r.id=d.current_revision_id
           JOIN managed_deck_cards c ON c.revision_id=r.id
           WHERE d.trashed_at IS NULL AND r.completeness <> 'main_only'
           ORDER BY d.id, c.position"""
    )
    for (identity, name, revision), cards in groupby(rows, lambda r: tuple(r[:3])):
        yield identity, name, revision, [(r[3], r[4], r[5]) for r in cards]


def _arena(status):
    from .card_art import _printings

    if not status.get("decks"):
        return
    index, _ = _printings()
    complete = {
        d["arena_id"]
        for d in status.get("_roster", [])
        if d.get("contents_loaded") and len(d.get("piles", [])) == 4
    }
    for deck in status.get("decks", []):
        identity = deck["id"]
        if identity not in complete:
            continue
        cards = [
            (c["section"], (index.get(c["arena_id"]) or (None,))[0], c["quantity"])
            for c in status["_cards"][identity]
        ]
        yield identity, deck["name"], status["refreshed_at"], cards


def matches(conn, scope, status):
    if scope not in ("saved", "arena"):
        raise dm.DeckManagerError("Choose Saved Locally or Arena.")
    source = _saved(conn) if scope == "saved" else _arena(status)
    lists = []
    for identity, name, version, cards in source:
        if any(not label or label.startswith(("Card #", "Unknown Card")) for _, label, _ in cards):
            continue
        counts = Counter()
        for section, label, quantity in cards:
            counts[(section, label.strip().lower())] += quantity
        main = {key: n for key, n in counts.items() if key[0] in MAIN}
        if main:
            lists.append(
                (dict(id=identity, name=name, version=version), counts, main, sum(main.values()))
            )
    lists.sort(key=lambda d: (d[0]["name"].casefold(), d[0]["id"]))
    return {"pairs": _pairs(lists), "checked": len(lists)}


def _pairs(lists):
    # Index copied lists once. For near matches, intersect only decks sharing
    # a card. A card counts only up to its smaller quantity in that section.
    exact, names = {}, {}
    postings = defaultdict(list)
    pairs = []
    for i, (deck, counts, main, size) in enumerate(lists):
        key = frozenset(counts.items())
        label = deck["name"].strip().casefold()
        same_name = names.setdefault(label, i)
        match = exact.get(key)
        if match is not None:
            pairs.append(dict(left=lists[match][0], right=deck, kind="exact", percent=100))
        else:
            exact[key] = i
            shared = Counter()
            for card, quantity in main.items():
                for j, other in postings[card]:
                    shared[j] += min(quantity, other)
                postings[card].append((i, quantity))
            best = max(shared, key=lambda j: shared[j] / max(size, lists[j][3]), default=None)
            if best is not None:
                percent = 100 * shared[best] // max(size, lists[best][3])
                if percent >= 90:
                    match = best
                    pairs.append(
                        dict(left=lists[best][0], right=deck, kind="similar", percent=percent)
                    )
        if same_name != match and lists[same_name][1] != counts:
            other = lists[same_name]
            common = sum(min(n, other[2].get(k, 0)) for k, n in main.items())
            pairs.append(
                dict(
                    left=other[0],
                    right=deck,
                    kind="name",
                    percent=100 * common // max(size, other[3]),
                )
            )
    order = {"exact": 0, "similar": 1, "name": 2}
    return sorted(pairs, key=lambda pair: (order[pair["kind"]], -pair["percent"]))
