import type { DuplicateDeck, DuplicateResults } from './deckManagerApi';

type Pair = DuplicateResults['pairs'][number];
export type DuplicateGroup = {
  key: string;
  kind: Pair['kind'];
  decks: DuplicateDeck[];
  percent?: number;
};

const nameKey = (deck: DuplicateDeck) => deck.name.trim().toLowerCase();

/** The API links each identical list to its first copy. Collect each group once,
 * without generating every possible pairing or loading individual deck lists. */
export function reviewResults(data: DuplicateResults, names: Map<string, Map<string, string>>) {
  const exact = new Map<string, DuplicateDeck[]>();
  const byName = new Map<string, Map<string, DuplicateDeck>>();
  const conflicts = new Map<string, number>();
  const similar: Pair[] = [];

  for (const pair of data.pairs) {
    const { left, right, kind } = pair;
    for (const deck of [left, right]) {
      const key = nameKey(deck);
      const group = byName.get(key) ?? new Map<string, DuplicateDeck>();
      group.set(deck.id, deck);
      byName.set(key, group);
    }
    if (kind === 'exact') {
      const copies = exact.get(left.id) ?? [left];
      copies.push(right);
      exact.set(left.id, copies);
    } else if (kind === 'name') {
      conflicts.set(nameKey(left), pair.percent);
    } else {
      similar.push(pair);
    }
  }

  // Labels belong to IDs across all groups and rescans in the open dialog.
  // Two same-name copies may both be paired with a differently named original.
  for (const [key, decks] of byName) {
    if (decks.size < 2) continue;
    const group = names.get(key) ?? new Map<string, string>();
    for (const id of decks.keys()) {
      if (!group.has(id)) group.set(id, group.size < 26 ? String.fromCharCode(65 + group.size) : String(group.size + 1));
    }
    names.set(key, group);
  }

  function labeled(deck: DuplicateDeck) {
    const label = names.get(nameKey(deck))?.get(deck.id);
    return label ? { ...deck, name: `${deck.name} (${label})` } : deck;
  }

  const groups: DuplicateGroup[] = [];
  const copies = new Map<string, DuplicateDeck[]>();
  for (const [id, decks] of exact) {
    for (const deck of decks) copies.set(deck.id, decks);
    groups.push({ key: 'exact:' + id, kind: 'exact', decks: decks.map(labeled) });
  }
  // Similarity is pair-specific. A and B can both match C without matching each other.
  for (const { left, right, percent } of similar) {
    groups.push({ key: 'similar:' + right.id, kind: 'similar', decks: [labeled(left), labeled(right)], percent });
  }
  for (const [key, decks] of byName) {
    const percent = conflicts.get(key);
    if (percent === undefined && decks.size < 3) continue;
    const members = Array.from(decks.values());
    const first = copies.get(members[0].id);
    if (first && members.every(deck => copies.get(deck.id) === first)) continue;
    groups.push({ key: 'name:' + key, kind: 'name', decks: members.map(labeled), percent: members.length === 2 ? percent : undefined });
  }
  return { checked: data.checked, groups, copies };
}
