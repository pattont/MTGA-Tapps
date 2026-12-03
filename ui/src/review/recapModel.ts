/**
 * The Review page's game recap (Game details): what helps you remember a
 * loss, read from the game page's payload (`GET /api/game`) and, when it
 * answers, `/api/game/share` (local card pictures and the replay facts the
 * turn table reads). Pure: the modal draws what this returns.
 *
 * The turn table is the game report's own (`share/pdf/turns.ts`, a pure
 * module that draws nothing), so a game reads the same in the PDF and here.
 */
import type { GameDetail, GameShare } from '../api';
import { turnFacts } from '../share/shareGame';
import { buildTurns, type EventFact, type TurnItem, type TurnRow } from '../share/pdf/turns';

/** The most of their cards the recap lists. */
export const THEIR_CARDS_SHOWN = 10;

export interface RecapHand {
  /** The kept hand, in hand order. */
  kept: string[];
  /** "Kept 7", "Kept 6 after one mulligan", "Kept 5 after two mulligans". */
  label: string;
}

export interface RecapItem {
  kind: 'land' | 'spell' | 'attack';
  /** Card names: one for a land or a spell, the attackers for an attack (each name once). */
  names: string[];
  /** An attack's count per name, when a name attacked more than once ("Cadet ×3"). */
  counts?: number[];
  countered?: boolean;
}

/** The attackers, each name once with how many attacked. */
function attackOf(names: readonly string[]): RecapItem {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const unique = [...counts.keys()];
  const many = unique.some((name) => (counts.get(name) ?? 0) > 1);
  return { kind: 'attack', names: unique, ...(many ? { counts: unique.map((name) => counts.get(name) ?? 1) } : {}) };
}

export interface RecapTurn {
  turn: number;
  /** Whose turn it was; null when nothing recorded says. */
  whose: 'you' | 'them' | null;
  you: RecapItem[];
  them: RecapItem[];
  /** Life after the turn: you, then them. */
  life: [number, number];
  /** Change over the turn: you, then them. */
  change: [number, number];
}

export interface RecapLifePoint {
  turn: number;
  you: number;
  opp: number;
}

export interface GameRecap {
  hand: RecapHand | null;
  /** Life at the start, then after each turn (the life chart). Empty without a timeline. */
  life: RecapLifePoint[];
  turns: RecapTurn[];
  /**
   * Why there is no turn table: `none` (no printed log for this game), `other`
   * (the log runs past the game's turns, so it holds another game's events),
   * or null when the table is there.
   */
  noTurns: 'none' | 'other' | null;
  /** The log stops before the game's last turn. */
  logStopsAt: number | null;
  theirCards: { name: string; plays: number }[];
  /** Picture urls by card name, from `/api/game/share` (empty when it did not answer). */
  images: Record<string, string>;
  note: string;
}

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];

export function keptLabel(kept: number, mulligans: number | null | undefined): string {
  const count = typeof mulligans === 'number' && mulligans > 0 ? mulligans : 0;
  if (!count) return `Kept ${kept}`;
  const word = WORDS[count] ?? String(count);
  return `Kept ${kept} after ${word} ${count === 1 ? 'mulligan' : 'mulligans'}`;
}

function isLand(card: { display_name: string; type_category: string }): boolean {
  return card.type_category.toLocaleLowerCase() === 'land' || card.display_name.trimEnd().endsWith('(Land)');
}

/** A turn's items as the recap lists them: spells first, then lands, then attacks. */
function itemsOf(items: readonly TurnItem[]): RecapItem[] {
  const spells: RecapItem[] = [];
  const lands: RecapItem[] = [];
  const attacks: RecapItem[] = [];
  for (const item of items) {
    if (item.kind === 'cast') spells.push({ kind: 'spell', names: [item.name], ...(item.countered ? { countered: true } : {}) });
    else if (item.kind === 'land') lands.push({ kind: 'land', names: [item.name] });
    else attacks.push(attackOf(item.attackers.map((attacker) => attacker.name)));
  }
  return [...spells, ...lands, ...attacks];
}

function turnOf(row: TurnRow): RecapTurn {
  return {
    turn: row.turn,
    whose: row.active === 'player' ? 'you' : row.active === 'opponent' ? 'them' : null,
    you: itemsOf(row.player.items),
    them: itemsOf(row.opponent.items),
    life: row.life,
    change: row.change,
  };
}

export function gameRecap(detail: GameDetail, share: GameShare<EventFact> | null): GameRecap {
  const { player, opponent } = detail;
  const startingLife: [number, number] = [player.starting_life ?? 20, opponent.starting_life ?? 20];
  const timeline = detail.timeline ?? [];
  const facts = turnFacts(detail);
  const rows = facts.logRunsPast || !timeline.length
    ? []
    : buildTurns({ timeline, turns: detail.turns, facts: share?.facts ?? {}, startingLife });
  const turns = rows.map(turnOf);
  const life: RecapLifePoint[] = turns.length
    ? [{ turn: 0, you: startingLife[0], opp: startingLife[1] }, ...turns.map((row) => ({ turn: row.turn, you: row.life[0], opp: row.life[1] }))]
    : [];

  const keptCards = [...(detail.opening_hand ?? [])]
    .sort((a, b) => a.hand_position - b.hand_position)
    .map((card) => card.display_name)
    .filter(Boolean);
  const hand = keptCards.length ? { kept: keptCards, label: keptLabel(keptCards.length, player.mulligans) } : null;

  const theirCards = (detail.opponent_cards ?? [])
    .filter((card) => card.played_count > 0 && !isLand(card) && !/^Card #\d+$/u.test(card.display_name))
    .sort((a, b) => b.played_count - a.played_count || a.display_name.localeCompare(b.display_name))
    .slice(0, THEIR_CARDS_SHOWN)
    .map((card) => ({ name: card.display_name, plays: card.played_count }));

  const images: Record<string, string> = {};
  for (const [name, card] of Object.entries(share?.cards ?? {})) {
    if (card.image_url) images[name] = card.image_url;
  }

  return {
    hand,
    life,
    turns,
    noTurns: turns.length ? null : facts.logRunsPast ? 'other' : 'none',
    logStopsAt: turns.length && facts.logStopsEarly ? facts.logTurn : null,
    theirCards,
    images,
    note: (detail.annotation?.note ?? '').trim(),
  };
}

/** "+3" / "−4" / "" for a life change over a turn. */
export function changeText(change: number): string {
  if (!change) return '';
  return change > 0 ? `+${change}` : `−${Math.abs(change)}`;
}

/**
 * Where a game sits in the list shown behind the recap, and the games either
 * side of it. A game that left the list (its last reason taken off on the
 * Reviewed tab) keeps its place: Previous and Next step from where it was.
 */
export function recapStep(
  ids: readonly string[],
  gameId: string,
  lastIndex: number,
): { index: number | null; position: string; prev: string | null; next: string | null } {
  const index = ids.indexOf(gameId);
  if (index >= 0) {
    return {
      index,
      position: `${index + 1} of ${ids.length}`,
      prev: index > 0 ? ids[index - 1] : null,
      next: index < ids.length - 1 ? ids[index + 1] : null,
    };
  }
  const at = Math.max(0, Math.min(lastIndex, ids.length));
  return {
    index: null,
    position: ids.length ? `Not in this list (${ids.length} in it)` : 'Not in this list',
    prev: at > 0 ? ids[at - 1] : null,
    next: at < ids.length ? ids[at] : null,
  };
}

/** Arrow keys step the recap, except while typing or on a control that uses them. */
export function arrowStepsRecap(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return true;
  const element = target as HTMLElement;
  if (element.isContentEditable) return false;
  return !element.closest('input, textarea, select, [role="combobox"], [role="listbox"], [role="slider"]');
}
