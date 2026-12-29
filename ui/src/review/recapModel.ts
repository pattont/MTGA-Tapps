/**
 * The Review page's game recap (Game details): what helps you remember a
 * game, read from the game page's payload (`GET /api/game`) and, when it
 * answers, `/api/game/share` (local card pictures). Pure: the modal draws
 * what this returns. The timeline is the game page's own (`TimelineList`
 * over `timeline`), with both players' names taken out first.
 */
import type { GameDetail, GameOpeningHandRow, GameShare, GameTimelineRow, LifePoint, OpponentVisibleCardRow } from '../api';
import { lifeSeries } from '../ai/secondOpinion';
import { replaceOpponentName } from '../share/names';

/** One of the opponent's cards as the recap draws it: a picture with a line under it. */
export interface TheirCard {
  name: string;
  /** The turn it was first seen (cast, played or revealed), when the tracker knows. */
  turn: number | null;
  /** The words under the picture: "Turn 3 · ×2", "Milled on turn 4", "Discarded ×2". */
  caption: string;
}

/** What the opponent showed in the game, in the order it came. */
export interface TheirCards {
  /** Nonland cards they cast. */
  played: TheirCard[];
  /** Lands they played, by name, with how many. */
  lands: { name: string; count: number }[];
  /** Cards shown without being cast: discarded, milled, exiled, a revealed draw. */
  revealed: TheirCard[];
}

export interface RecapHand {
  /** The kept hand, in hand order. */
  kept: GameOpeningHandRow[];
  /** "Kept 7", "Kept 6 after one mulligan", "Kept 5 after two mulligans". */
  label: string;
}

export interface GameRecap {
  hand: RecapHand | null;
  /** Recorded changes, falling back to end-of-turn totals from older timelines. */
  life: LifePoint[];
  /** The game page's timeline rows with no player's name left in them. */
  timeline: GameTimelineRow[];
  details?: GameTimelineRow[];
  theirCards: TheirCards;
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

function timelineLife({ timeline, player, opponent }: GameDetail): LifePoint[] {
  const points = lifeSeries(timeline ?? []);
  if (!points.length) return [];
  return [
    { turn_number: 0, player_life: player.starting_life ?? 20, opponent_life: opponent.starting_life ?? 20 },
    ...points.map(({ turn, you, opp }) => ({ turn_number: turn, player_life: you, opponent_life: opp })),
  ];
}

export function gameRecap(detail: GameDetail, share: GameShare | null): GameRecap {
  const { player, opponent } = detail;
  const timeline = detail.timeline ?? [];
  const life = detail.life_curve.length > 1 ? detail.life_curve : timelineLife(detail);

  const keptCards = [...(detail.opening_hand ?? [])]
    .filter((card) => card.display_name)
    .sort((a, b) => a.hand_position - b.hand_position);
  const hand = keptCards.length ? { kept: keptCards, label: keptLabel(keptCards.length, player.mulligans) } : null;

  const theirCards = theirCardsOf(detail.opponent_cards ?? []);

  const images: Record<string, string> = {};
  for (const [name, card] of Object.entries(share?.cards ?? {})) {
    if (card.image_url) images[name] = card.image_url;
  }

  return {
    hand,
    life,
    timeline: timelineWithoutNames(timeline, player.display_name, opponent.display_name),
    ...(detail.timeline_details
      ? { details: timelineWithoutNames(detail.timeline_details, player.display_name, opponent.display_name) }
      : {}),
    theirCards,
    images,
    note: (detail.annotation?.note ?? '').trim(),
  };
}

const times = (count: number) => (count > 1 ? ` ×${count}` : '');

/** The first turn a card was cast or played, else first seen; null when neither is known. */
function firstTurn(card: OpponentVisibleCardRow): number | null {
  const played = (card.turns_played ?? []).filter((turn) => Number.isFinite(turn));
  if (played.length) return Math.min(...played);
  return typeof card.first_seen_turn === 'number' ? card.first_seen_turn : null;
}

function byTurn(a: TheirCard, b: TheirCard): number {
  return (a.turn ?? Number.POSITIVE_INFINITY) - (b.turn ?? Number.POSITIVE_INFINITY) || a.name.localeCompare(b.name);
}

/** The ways a card was shown without being cast, in words ("Milled ×2 · Discarded"). */
function revealedWords(card: OpponentVisibleCardRow): string {
  return [
    card.discarded_count ? `Discarded${times(card.discarded_count)}` : null,
    card.milled_count ? `Milled${times(card.milled_count)}` : null,
    card.exiled_count ? `Exiled${times(card.exiled_count)}` : null,
    card.drawn_count ? `Seen drawn${times(card.drawn_count)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * The opponent's cards the tracker saw, as the game page's Opponent Deck
 * splits them: what they cast (every nonland card, by the turn it first came),
 * their lands as one line, and what was revealed without being cast. A card
 * cast and later discarded is in both. "Card #N" (a card the tracker could not
 * name) is left out.
 */
export function theirCardsOf(rows: readonly OpponentVisibleCardRow[]): TheirCards {
  const named = rows.filter((card) => card.display_name && !/^Card #\d+$/u.test(card.display_name));
  const played = named
    .filter((card) => card.played_count > 0 && !isLand(card))
    .map((card) => {
      const turn = firstTurn(card);
      const plays = card.played_count > 1 ? `×${card.played_count}` : '';
      return { name: card.display_name, turn, caption: turn !== null ? [`Turn ${turn}`, plays].filter(Boolean).join(' · ') : `Cast${times(card.played_count)}` };
    })
    .sort(byTurn);
  const lands = named
    .filter((card) => card.played_count > 0 && isLand(card))
    .map((card) => ({ card, turn: firstTurn(card) }))
    .sort((a, b) => (a.turn ?? Number.POSITIVE_INFINITY) - (b.turn ?? Number.POSITIVE_INFINITY) || a.card.display_name.localeCompare(b.card.display_name))
    .map(({ card }) => ({ name: card.display_name, count: card.played_count }));
  const revealed = named
    .map((card) => ({ card, words: revealedWords(card) }))
    .filter(({ words }) => words)
    .map(({ card, words }) => {
      const turn = typeof card.first_seen_turn === 'number' ? card.first_seen_turn : null;
      // The first sighting is the reveal only for a card never cast and shown one way, once.
      const single = card.played_count === 0 && turn !== null && !/×| · /u.test(words);
      return { name: card.display_name, turn, caption: single ? `${words} on turn ${turn}` : words };
    })
    .sort(byTurn);
  return { played, lands, revealed };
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
