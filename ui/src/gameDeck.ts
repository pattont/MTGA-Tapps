/**
 * The game page's Your Deck: the deck a game was played with, as stacks of
 * cards by type. Pure rules here (groups, order, columns, words); the drawing
 * is `components/GameDeckStacks.tsx`.
 */
import { colorComboLabel, colorsFromDeckName } from './colorCombos';
import type {
  DeckChanges,
  GameDeckCardRow,
  GameParticipant,
  GameTimelineRow,
  MatchSwaps,
  OpponentVisibleCardRow,
} from './api';
import { frontFace } from './commanderNames';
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

/** One card boarded in or out for this game: how many copies changed. */
export interface DeckSwap {
  name: string;
  count: number;
}

/**
 * What changed in the main deck for this game (Bo3 game 2 or 3): the cards
 * brought in and taken out against the match's first deck, most copies first,
 * then by name. Null when the game has no comparison (game 1, Bo1).
 */
export function deckSwaps(changes: DeckChanges | null | undefined): { in: DeckSwap[]; out: DeckSwap[] } | null {
  if (!changes) return null;
  const rows = [...changes.cards, ...changes.removed].filter((row) => row.delta !== 0);
  const side = (keep: (delta: number) => boolean) =>
    rows
      .filter((row) => keep(row.delta))
      .map((row) => ({ name: row.display_name, count: Math.abs(row.delta) }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { in: side((delta) => delta > 0), out: side((delta) => delta < 0) };
}

/** Match rows compare consecutive games. Older payloads only compare with the first recorded list. */
export function gameSideboarding(
  gameNumber: number | null | undefined,
  previous: MatchSwaps | null | undefined,
  changes: DeckChanges | null | undefined,
) {
  if (!gameNumber || gameNumber <= 1 || previous === null) return null;
  const base = gameNumber - 1;
  const sameBase = changes?.base_game_number === base;
  const asSwap = ({ name, quantity }: MatchSwaps['in'][number]) => ({ name, count: quantity });
  const swaps = previous
    ? { in: previous.in.map(asSwap), out: previous.out.map(asSwap) }
    : deckSwaps(sameBase ? changes : null);
  if (!swaps) return null;
  return { base, ...swaps, totals: changes ? swapTotalsText(changes, sameBase) : null };
}

/** "+2 Negate" / "−2 Opt" (a real minus sign). */
export function swapText(swap: DeckSwap, direction: 'in' | 'out'): string {
  return `${direction === 'in' ? '+' : '−'}${swap.count} ${swap.name}`;
}

/**
 * Only show "was" counts when the totals refer to the preceding game.
 */
export function swapTotalsText(changes: DeckChanges, showPrevious = true): string {
  const part = (now: number, before: number, one: string, many: string) =>
    `${now} ${now === 1 ? one : many}${showPrevious && now !== before ? `, was ${before}` : ''}`;
  return `${part(changes.deck_total, changes.base_deck_total, 'card', 'cards')} · ${part(changes.lands, changes.base_lands, 'land', 'lands')}`;
}

/** Up to this many different sideboard cards sit in one row; more make even rows. */
export const SIDEBOARD_ROW_MAX = 10;

/**
 * The sideboard's cards in rows: one row up to `SIDEBOARD_ROW_MAX` different
 * cards, past that as few even rows as hold them (15 cards: 8 and 7).
 */
export function sideboardRows<T>(cards: T[]): T[][] {
  const rows = Math.max(1, Math.ceil(cards.length / SIDEBOARD_ROW_MAX));
  const perRow = Math.ceil(cards.length / rows);
  return Array.from({ length: rows }, (_, row) => cards.slice(row * perRow, (row + 1) * perRow)).filter(
    (row) => row.length > 0,
  );
}

export function isLandCard(card: { display_name: string; type_category: string }): boolean {
  return card.type_category.toLocaleLowerCase() === 'land' || card.display_name.trimEnd().endsWith('(Land)');
}

/** Arena import text for this game only. A card can be revealed, discarded
 * and cast, so use the largest count from any one source, never their sum. */
export function opponentDecklist(
  cards: OpponentVisibleCardRow[],
  commanders: GameParticipant['commanders'],
  timeline: Pick<GameTimelineRow, 'text'>[],
): string | null {
  const known = (name: string) => name && name !== 'Unknown' && !name.startsWith('Card #');
  const leaders = new Set((commanders ?? []).map((row) => row.card_name.trim()).filter(known));
  const commandZone = new Set([...leaders].map(frontFace));
  const deck = new Map<string, number>();
  function observe(name: string, count: number) {
    if (known(name) && !commandZone.has(frontFace(name)) && count > (deck.get(name) ?? 0)) {
      deck.set(name, count);
    }
  }
  for (const card of cards) {
    const count = Math.max(
      card.played_count,
      card.drawn_count ?? 0,
      card.discarded_count ?? 0,
      card.milled_count ?? 0,
      card.exiled_count ?? 0,
    );
    observe(card.display_name.trim(), count);
  }
  // Reveals without a zone change appear only in the public log. Match
  // opponent_history._PUBLIC and count repeated names within one reveal.
  for (const { text } of timeline) {
    const reveal = /^(?:\[[0-9:]+\] )?Opponent: revealed (\[.+\])(?: from \w+)?$/u.exec(text.trim());
    if (!reveal) continue;
    const batch = new Map<string, number>();
    for (const [, name] of reveal[1].matchAll(/\[([^\]]+)\]/gu)) {
      batch.set(name, (batch.get(name) ?? 0) + 1);
    }
    for (const [name, count] of batch) observe(name, count);
  }
  if (!deck.size && !leaders.size) return null;
  const lines = leaders.size ? ['Commander', ...[...leaders].map((name) => '1 ' + name), ''] : [];
  lines.push('Deck');
  for (const [name, count] of deck) lines.push(count + ' ' + name);
  return lines.join('\n');
}

export function opponentDeckDisplay(opponent: GameParticipant) {
  // A running tracker from before the fix can still return the observed
  // colors alongside the corrected name. Use one value for display and edits.
  const corrected = opponent.deck_label_source === 'user' || opponent.deck_label_source === 'renamed';
  const namedColors = corrected ? colorsFromDeckName(opponent.deck_label) : undefined;
  const colors = namedColors ?? opponent.colors;
  const colorLabel = namedColors ? colorComboLabel(namedColors) : opponent.color_label;

  // A blank Deck AI name is no name.
  const archetype = opponent.deck_archetype?.trim() ? opponent.deck_archetype : null;
  const label = opponent.deck_label !== undefined ? opponent.deck_label : (archetype ?? opponent.color_label);
  return { colors, colorLabel, archetype, label };
}
