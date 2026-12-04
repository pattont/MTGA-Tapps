/** The game page's kept hand: what the summary above the card pictures says. */

export interface HandTypeCount {
  type: string;
  count: number;
}

const PLURALS: Record<string, string> = {
  Sorcery: 'Sorceries',
  Other: 'Other',
};

/** A card's first type ("Creature, Artifact" is a Creature); "Other" when unknown. */
export function primaryType(type: string | null | undefined): string {
  return (
    String(type ?? '')
      .split(',')[0]
      .trim() || 'Other'
  );
}

/**
 * A hand's cards counted by type: lands first (the first thing a keep is
 * judged by), then the type with the most cards, a tie by name; Other last.
 * A row with a `quantity` (a decklist line) counts that many cards.
 */
export function handTypeCounts(
  cards: { type_category: string | null | undefined; quantity?: number }[],
): HandTypeCount[] {
  const counts = new Map<string, number>();
  for (const card of cards) {
    const type = primaryType(card.type_category);
    counts.set(type, (counts.get(type) ?? 0) + (card.quantity ?? 1));
  }
  const rank = (type: string) => (type === 'Land' ? 0 : type === 'Other' ? 2 : 1);
  return [...counts.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => rank(a.type) - rank(b.type) || b.count - a.count || a.type.localeCompare(b.type));
}

/** "3 Lands", "1 Creature", "2 Sorceries", "1 Other". */
export function typeCountText({ type, count }: HandTypeCount): string {
  const word = count === 1 ? type : (PLURALS[type] ?? `${type}s`);
  return `${count} ${word}`;
}

/** "7 cards", "1 card". */
export function handSizeText(count: number): string {
  return `${count} ${count === 1 ? 'card' : 'cards'}`;
}
