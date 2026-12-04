/**
 * The Review page's game recap (Game details): what helps you remember a
 * game, read from the game page's payload (`GET /api/game`) and, when it
 * answers, `/api/game/share` (local card pictures). Pure: the modal draws
 * what this returns. The timeline is the game page's own (`TimelineList`
 * over `timeline`), with both players' names taken out first.
 */
import type { GameDetail, GameShare, GameTimelineRow } from '../api';
import { lifeSeries } from '../ai/secondOpinion';
import { replaceOpponentName } from '../share/names';

/** The most of their cards the recap lists. */
export const THEIR_CARDS_SHOWN = 10;

export interface RecapHand {
  /** The kept hand, in hand order. */
  kept: string[];
  /** "Kept 7", "Kept 6 after one mulligan", "Kept 5 after two mulligans". */
  label: string;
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
  /** The game page's timeline rows with no player's name left in them. */
  timeline: GameTimelineRow[];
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

/**
 * Timeline rows with both players' display names out, under the share name
 * rule (`share/names.ts`; card names in brackets are never touched): the
 * opponent's becomes "Opponent", the player's own "You". The Review page
 * shows no name, and a line (a concession, an ending) can carry one.
 */
export function timelineWithoutNames(
  rows: readonly GameTimelineRow[],
  playerName: string | null | undefined,
  opponentName: string | null | undefined,
): GameTimelineRow[] {
  const clean = (text: string) =>
    replaceOpponentName(replaceOpponentName(text, opponentName, 'Opponent'), playerName, 'You');
  if (!String(playerName ?? '').trim() && !String(opponentName ?? '').trim()) return [...rows];
  return rows.map((row) => ({
    ...row,
    text: clean(row.text ?? ''),
    text_segments: (row.text_segments ?? []).map((segment) =>
      segment.kind === 'text' ? { ...segment, text: clean(segment.text) } : segment,
    ),
  }));
}

export function gameRecap(detail: GameDetail, share: GameShare | null): GameRecap {
  const { player, opponent } = detail;
  const timeline = detail.timeline ?? [];
  const points = lifeSeries(timeline);
  const life: RecapLifePoint[] = points.length
    ? [{ turn: 0, you: player.starting_life ?? 20, opp: opponent.starting_life ?? 20 }, ...points]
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
    timeline: timelineWithoutNames(timeline, player.display_name, opponent.display_name),
    theirCards,
    images,
    note: (detail.annotation?.note ?? '').trim(),
  };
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
