/**
 * The game page's Your Deck: the deck a game was played with, as stacks of
 * cards by type. Pure rules here (groups, order, columns, words); the drawing
 * is `components/GameDeckStacks.tsx`.
 */
import type { GameDeckCardRow } from './api';
import { TYPE_GROUPS } from './deckCardGroups';
import { handSizeText, handTypeCounts, primaryType, type HandTypeCount } from './openingHand';

/** A column holds at most this many cards; a longer group continues in another column. */
export const MAX_STRIPS_PER_COLUMN = 14;

export interface DeckStack {
  /** `commander`, a `TYPE_GROUPS` type, or `sideboard`. */
  key: string;
  /** The heading without its count: "Creatures", "Commander", "Sideboard". */
  label: string;
  /** Cards in the group, copies counted. */
  count: number;
  /** The group's cards split into columns, each at most `MAX_STRIPS_PER_COLUMN` long. */
  columns: GameDeckCardRow[][];
}

export interface DeckStacks {
  /** Commander (Brawl) first, then the main deck by type, lands last. */
  main: DeckStack[];
  /** The sideboard as one group, or null when the game has none. */
  sideboard: DeckStack | null;
}

/** Mana values by card name (the page's mana-cost map gives `cmc`). */
export type ManaValues = (name: string) => number | null | undefined;

const KNOWN_TYPES = new Set<string>(TYPE_GROUPS.map((group) => group.type));
const TYPE_RANK = new Map<string, number>(TYPE_GROUPS.map((group, index) => [group.type, index]));

/** The `TYPE_GROUPS` type a card goes under: its first type, Other when not one of them. */
export function stackType(typeCategory: string | null | undefined): string {
  const type = primaryType(typeCategory);
  return KNOWN_TYPES.has(type) ? type : 'Other';
}

const copies = (cards: GameDeckCardRow[]) => cards.reduce((total, card) => total + card.quantity, 0);

/** Cheapest first, then by name; a card with no known mana value goes after the rest. */
export function byManaValue(cards: GameDeckCardRow[], manaValue: ManaValues): GameDeckCardRow[] {
  const value = (card: GameDeckCardRow) => manaValue(card.display_name) ?? 100;
  return [...cards].sort(
    (a, b) => value(a) - value(b) || a.display_name.localeCompare(b.display_name),
  );
}

/**
 * A group's cards in columns of at most `max`, as even as they go: 18 cards
 * are two columns of 9, not 14 and 4.
 */
export function splitColumns<T>(cards: T[], max = MAX_STRIPS_PER_COLUMN): T[][] {
  if (cards.length === 0) return [];
  const columns = Math.ceil(cards.length / max);
  const size = Math.ceil(cards.length / columns);
  const out: T[][] = [];
  for (let start = 0; start < cards.length; start += size) out.push(cards.slice(start, start + size));
  return out;
}

function stack(key: string, label: string, cards: GameDeckCardRow[]): DeckStack {
  return { key, label, count: copies(cards), columns: splitColumns(cards) };
}

/**
 * The deck as stacks: the commander(s) first, then one group per type in
 * `TYPE_GROUPS` order (creatures first, lands last), each by mana value then
 * name, and the sideboard apart, by type then mana value then name.
 */
export function deckStacks(cards: GameDeckCardRow[], manaValue: ManaValues): DeckStacks {
  const commanders = cards.filter((card) => card.deck_zone === 'commander');
  const main = cards.filter((card) => card.deck_zone === 'deck');
  const side = cards.filter((card) => card.deck_zone === 'sideboard');
  const groups: DeckStack[] = [];
  if (commanders.length) {
    groups.push(stack('commander', commanders.length > 1 ? 'Commanders' : 'Commander', byManaValue(commanders, manaValue)));
  }
  for (const group of TYPE_GROUPS) {
    const members = main.filter((card) => stackType(card.type_category) === group.type);
    if (members.length) groups.push(stack(group.type, group.label, byManaValue(members, manaValue)));
  }
  const rank = (card: GameDeckCardRow) => TYPE_RANK.get(stackType(card.type_category)) ?? 0;
  const sideboard = side.length
    ? stack(
        'sideboard',
        'Sideboard',
        byManaValue(side, manaValue).sort((a, b) => rank(a) - rank(b)),
      )
    : null;
  return { main: groups, sideboard };
}

/** "Creatures (18)", "Commander (1)", "Sideboard (15)". */
export function stackHeading(group: DeckStack): string {
  return `${group.label} (${group.count})`;
}

/** The line above the stacks: the deck's size (commander included, sideboard not) and its types, lands first. */
export function deckSummary(cards: GameDeckCardRow[]): { size: string; types: HandTypeCount[] } {
  const inDeck = cards.filter((card) => card.deck_zone !== 'sideboard');
  return { size: handSizeText(copies(inDeck)), types: handTypeCounts(inDeck) };
}

/** A card's accessible name: "4 Lightning Strike, Instant". */
export function cardLabel(card: GameDeckCardRow): string {
  return `${card.quantity} ${card.display_name}, ${primaryType(card.type_category)}`;
}
