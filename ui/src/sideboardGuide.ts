/**
 * The Sideboard guide's pure helpers: the plan's count line, lines that no
 * longer fit the decklist, "made N of M", the draft started from the last
 * match, the picker's decks and default, and the editor's draft operations.
 */

import type {
  CardCount,
  DecklistLine,
  PlanLine,
  SideboardDeckOption,
  SideboardDecklist,
  SideboardEvidence,
  SideboardPlan,
  SwapRow,
} from './sideboardApi';

export type Direction = 'in' | 'out';

/** A plan being edited: lines in each direction and the note. */
export interface PlanDraft {
  in: PlanLine[];
  out: PlanLine[];
  note: string;
}

export const EMPTY_DRAFT: PlanDraft = { in: [], out: [], note: '' };

export function sumLines(lines: readonly { quantity: number }[]): number {
  return lines.reduce((sum, line) => sum + line.quantity, 0);
}

export interface CountLine {
  base: number;
  added: number;
  removed: number;
  total: number;
  /** Below the main deck's size: Arena would refuse the deck. 61–63 is normal. */
  short: boolean;
}

/** "<base> +in −out = <total> cards"; the base is the newest list's main deck size. */
export function countLine(base: number, cardsIn: readonly PlanLine[], cardsOut: readonly PlanLine[]): CountLine {
  const added = sumLines(cardsIn);
  const removed = sumLines(cardsOut);
  const total = base + added - removed;
  return { base, added, removed, total, short: base > 0 && total < base };
}

export function countText(line: CountLine): string {
  return `${line.base} +${line.added} −${line.removed} = ${line.total} cards`;
}

function copiesByName(lines: readonly DecklistLine[]): Map<string, number> {
  const copies = new Map<string, number>();
  for (const line of lines) copies.set(line.name.toLowerCase(), (copies.get(line.name.toLowerCase()) ?? 0) + line.quantity);
  return copies;
}

/**
 * Plan lines that no longer fit the deck's newest list, by direction and
 * name: an In card not in the sideboard (or fewer copies), an Out card not
 * in the main deck (or fewer copies). Nothing is marked without a list.
 */
export function misfits(
  cardsIn: readonly PlanLine[],
  cardsOut: readonly PlanLine[],
  decklist: SideboardDecklist | null | undefined,
): Map<string, string> {
  const marks = new Map<string, string>();
  if (!decklist || decklist.main.length === 0) return marks;
  const side = copiesByName(decklist.sideboard);
  const main = copiesByName(decklist.main);
  for (const line of cardsIn) {
    if ((side.get(line.name.toLowerCase()) ?? 0) < line.quantity) marks.set(`in|${line.name}`, 'Not in your sideboard now');
  }
  for (const line of cardsOut) {
    if ((main.get(line.name.toLowerCase()) ?? 0) < line.quantity) marks.set(`out|${line.name}`, 'Not in your deck now');
  }
  return marks;
}

/** The saved list differs from the newest one (both known). */
export function listChanged(plan: SideboardPlan | null, decklist: SideboardDecklist | null | undefined): boolean {
  return Boolean(plan?.decklist_digest && decklist?.digest && plan.decklist_digest !== decklist.digest);
}

/** "made N of M" from the evidence, "never" when not made; null with no post-board games. */
export function madeText(swaps: readonly SwapRow[], direction: Direction, name: string, postGames: number): string | null {
  if (postGames <= 0) return null;
  const swap = swaps.find((row) => row.direction === direction && row.name.toLowerCase() === name.toLowerCase());
  return swap ? `made ${swap.games} of ${postGames}` : 'never';
}

/** The newest boarded game: its swaps, its game number and its match's date. */
export interface BoardedGame {
  in: CardCount[];
  out: CardCount[];
  number: number | null;
  date: string | null;
}

/** The newest match with a later game's swaps: its game 2 (or its first later game). */
export function lastBoardedGame(evidence: Pick<SideboardEvidence, 'matches'>): BoardedGame | null {
  for (const match of evidence.matches) {
    const later = match.games
      .filter((game) => (game.number ?? 0) >= 2 && (game.in.length > 0 || game.out.length > 0))
      .sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
    if (later.length > 0) return { in: later[0].in, out: later[0].out, number: later[0].number, date: match.date };
  }
  return null;
}

/** "Start from your last match": that match's game 2 swaps as a draft. */
export function lastMatchDraft(evidence: SideboardEvidence): PlanDraft | null {
  const game = lastBoardedGame(evidence);
  if (!game) return null;
  return {
    in: game.in.map((line) => ({ name: line.name, quantity: line.quantity })),
    out: game.out.map((line) => ({ name: line.name, quantity: line.quantity })),
    note: '',
  };
}

function listText(lines: readonly CardCount[]): string {
  return lines.map((line) => `${line.quantity} ${line.name}`).join(', ');
}

/** "Last match you brought in 2 Card A and took out 2 Card C." */
export function lastMatchSentence(evidence: SideboardEvidence): string | null {
  const game = lastBoardedGame(evidence);
  if (!game) return null;
  if (game.in.length && game.out.length) return `Last match you brought in ${listText(game.in)} and took out ${listText(game.out)}.`;
  if (game.in.length) return `Last match you brought in ${listText(game.in)}.`;
  return `Last match you took out ${listText(game.out)}.`;
}

/** The picker: your decks against it (most games first), then decks with a plan but no games in view. */
export function pickerDecks(decks: readonly SideboardDeckOption[], plans: readonly SideboardPlan[]): string[] {
  const names = decks.map((deck) => deck.deck_name).filter((name) => name && name !== '(unknown)');
  for (const plan of plans) {
    if (!names.includes(plan.own_deck)) names.push(plan.own_deck);
  }
  return names;
}

/**
 * The deck the tab shows with no `deck` in the address: the deck whose plan
 * was saved last, else the most Bo3 games against it, else the most games.
 */
export function defaultDeck(decks: readonly SideboardDeckOption[], plans: readonly SideboardPlan[]): string | null {
  const saved = [...plans].sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))[0];
  if (saved) return saved.own_deck;
  const usable = decks.filter((deck) => deck.deck_name && deck.deck_name !== '(unknown)');
  const byBo3 = [...usable].sort((a, b) => b.bo3_games - a.bo3_games || b.games - a.games)[0];
  return byBo3?.deck_name ?? null;
}

/** The plan for the deck among every plan against the group: by name, else by its Arena deck id (a rename). */
export function planFor(plans: readonly SideboardPlan[], deck: string, deckId: string | null): SideboardPlan | null {
  return plans.find((plan) => plan.own_deck === deck) ?? (deckId ? plans.find((plan) => plan.own_deck_id === deckId) ?? null : null);
}

export function draftOf(plan: SideboardPlan | null): PlanDraft {
  if (!plan) return { ...EMPTY_DRAFT, in: [], out: [] };
  return {
    in: plan.cards_in.map((line) => ({ name: line.name, quantity: line.quantity, arena_id: line.arena_id ?? null })),
    out: plan.cards_out.map((line) => ({ name: line.name, quantity: line.quantity, arena_id: line.arena_id ?? null })),
    note: plan.note ?? '',
  };
}

/** Adds a card (once: a card already on that side stays as it is; a card on the other side moves). */
export function addLine(draft: PlanDraft, direction: Direction, name: string, quantity = 1, arenaId: number | null = null): PlanDraft {
  const other: Direction = direction === 'in' ? 'out' : 'in';
  if (draft[direction].some((line) => line.name === name)) return draft;
  return {
    ...draft,
    [other]: draft[other].filter((line) => line.name !== name),
    [direction]: [...draft[direction], { name, quantity: Math.max(1, quantity), arena_id: arenaId }],
  };
}

/** One step up or down, kept between 1 and `max`. */
export function stepLine(draft: PlanDraft, direction: Direction, name: string, delta: number, max: number): PlanDraft {
  return {
    ...draft,
    [direction]: draft[direction].map((line) =>
      line.name === name ? { ...line, quantity: Math.max(1, Math.min(Math.max(1, max), line.quantity + delta)) } : line,
    ),
  };
}

export function removeLine(draft: PlanDraft, direction: Direction, name: string): PlanDraft {
  return { ...draft, [direction]: draft[direction].filter((line) => line.name !== name) };
}

/** The copies a line may step up to: the list's copies on that side, at least the line's own count; 4 without a list. */
export function maxCopies(decklist: SideboardDecklist | null | undefined, direction: Direction, line: PlanLine): number {
  const pool = direction === 'in' ? decklist?.sideboard : decklist?.main;
  const found = pool?.find((card) => card.name.toLowerCase() === line.name.toLowerCase());
  return Math.max(line.quantity, found?.quantity ?? (pool && pool.length > 0 ? line.quantity : 4));
}

/** The editor's Main deck chips: spells by mana value, lands last. */
export function mainDeckChips(decklist: SideboardDecklist): DecklistLine[] {
  const isLand = (line: DecklistLine) => /land/i.test(line.type);
  return [...decklist.main].sort(
    (a, b) =>
      Number(isLand(a)) - Number(isLand(b)) ||
      (a.mana_value ?? 99) - (b.mana_value ?? 99) ||
      a.name.localeCompare(b.name),
  );
}

/** A card's front face, as chips and the overlay show it. */
export function frontFace(name: string): string {
  return name.split(' // ')[0];
}

/** "1 match in Best-of-3 · 2 games after sideboarding" */
export function evidenceHint(evidence: Pick<SideboardEvidence, 'bo3_matches' | 'post_games'>): string {
  const matches = `${evidence.bo3_matches} ${evidence.bo3_matches === 1 ? 'match' : 'matches'} in Best-of-3`;
  const games = `${evidence.post_games} ${evidence.post_games === 1 ? 'game' : 'games'} after sideboarding`;
  return `${matches} · ${games}`;
}

/** The ledger's subtitle. */
export function ledgerSubtitle(postGames: number): string {
  if (postGames === 1) return '1 game after sideboarding so far';
  if (postGames < 3) return `Only ${postGames} games after sideboarding so far`;
  return `${postGames} games after sideboarding, against game 1 of the same match`;
}

/**
 * The record card's note when some counted matches had no result from Arena
 * and were settled from where they stopped (a player left one game ahead).
 */
export function inferredNote(count: number): string {
  if (count <= 0) return '';
  return count === 1
    ? ' 1 match is counted from where it stopped: a player left one game ahead.'
    : ` ${count} matches are counted from where they stopped: a player left one game ahead.`;
}
