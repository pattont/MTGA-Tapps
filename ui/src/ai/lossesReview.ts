/**
 * The losses review's pure parts: the strip of loss cards lettered A, B, C...
 * (from the games the review read, never from the model), the letters each
 * pattern names, and the words around it.
 */
import type {
  AiLossGame,
  AiLossesReply,
  AiLossesReview,
  AiLossesScope,
  AiReviewEstimate,
  MatchupDeckInfo,
  MatchupRow,
} from '../api';
import { opponentCommander } from '../commanderNames';
import { LOCAL_COST_TEXT, formatCost } from './aiCost';
import { costMoney } from './secondOpinion';

/** The losses a review may read (ai_losses.LOSS_COUNTS) and the default. */
export const LOSS_COUNTS = [5, 10, 20] as const;
export type LossCount = (typeof LOSS_COUNTS)[number];
export const DEFAULT_LOSSES: LossCount = 10;
/** The section shows from this many losses (ai_losses.MIN_LOSSES). */
export const MIN_LOSSES = 3;

/** A, B, ... Z, then AA, AB... (ai_losses.letter). */
export function letterOf(index: number): string {
  if (index < 26) return String.fromCharCode(65 + index);
  return letterOf(Math.floor(index / 26) - 1) + String.fromCharCode(65 + (index % 26));
}

export interface LossCard {
  letter: string;
  gameId: string;
  /** Null for a game no longer in this database. */
  game: AiLossGame | null;
}

/** The review's losses in its order (newest first), each with its row when known. */
export function lossCards(
  scope: Pick<AiLossesScope, 'game_ids'> | null | undefined,
  lossGames: Record<string, AiLossGame> | null | undefined,
): LossCard[] {
  return (scope?.game_ids ?? []).map((gameId, index) => ({
    letter: letterOf(index),
    gameId,
    game: lossGames?.[gameId] ?? null,
  }));
}

/** Each pattern's game letters, upper case and once each. */
export function patternGames(reply: Pick<AiLossesReply, 'patterns'> | null | undefined): string[][] {
  return (reply?.patterns ?? []).map((pattern) => [
    ...new Set((pattern.games ?? []).map((letter) => String(letter).trim().toUpperCase()).filter(Boolean)),
  ]);
}

/** A card under a lit pattern: lit, dimmed, or as it is (nothing lit, or a pattern with no games). */
export function cardTone(lit: readonly string[] | null, letter: string): 'hot' | 'dim' | '' {
  if (!lit || lit.length === 0) return '';
  return lit.includes(letter) ? 'hot' : 'dim';
}

/** The first pattern that names games: lit when the answer opens. */
export function firstLitPattern(reply: Pick<AiLossesReply, 'patterns'> | null | undefined): number | null {
  const games = patternGames(reply);
  const index = games.findIndex((letters) => letters.length > 0);
  return index >= 0 ? index : null;
}

/** How a loss ended, short: "conceded", "died", "timed out". */
export function endingWord(reason: string | null | undefined): string {
  const text = (reason ?? '').trim();
  if (!text || text === 'unknown') return 'lost';
  return text
    .replace(/^You\s+/u, '')
    .replace(/^reached 0 life$/u, 'died')
    .replace(/^lost to DrawFromEmptyLib$/u, 'drew from an empty library')
    .replace(/^got poisoned.*$/u, 'poisoned');
}

/**
 * Who a loss card names: the opponent's Brawl commander when the game knows it
 * (the deck's name, if any, then only in the card's tooltip), else the
 * opponent deck, else "Not named"; "Game not found" without a row.
 */
export function chipOpponent(game: AiLossGame | null): { text: string; commander: boolean; deck: string | null } {
  if (!game) return { text: 'Game not found', commander: false, deck: null };
  const commander = opponentCommander(game);
  if (commander) return { text: commander, commander: true, deck: game.opponent_deck ?? null };
  return { text: game.opponent_deck ?? 'Not named', commander: false, deck: null };
}

/** "T18 · conceded · mull" under a loss card. */
export function chipEnding(game: AiLossGame): string {
  const parts = [game.total_turns ? `T${game.total_turns}` : null, endingWord(game.outcome_reason)];
  if (game.mulligans > 0) parts.push(game.mulligans > 1 ? `mull ×${game.mulligans}` : 'mull');
  return parts.filter(Boolean).join(' · ');
}

export interface LandBar {
  seen: number;
  total: number;
  expected: number;
  /** Bar and mark positions, 0 to 100, on the larger of the two. */
  seenPct: number;
  expectedPct: number;
}

/** Lands seen against expected for one loss, or null when the game has no draw figures. */
export function landBar(game: AiLossGame | null): LandBar | null {
  if (!game || game.lands_seen == null || game.expected_lands_seen == null || !game.total_cards_seen) return null;
  const top = Math.max(game.lands_seen, game.expected_lands_seen, 1);
  return {
    seen: game.lands_seen,
    total: game.total_cards_seen,
    expected: game.expected_lands_seen,
    seenPct: Math.min(100, (game.lands_seen / top) * 100),
    expectedPct: Math.min(100, (game.expected_lands_seen / top) * 100),
  };
}

/** "AI Coach on your losses" / "... to Dimir Doomsday". */
export function lossesTitle(opponent: string | null | undefined): string {
  return opponent ? `AI Coach on your losses to ${opponent}` : 'AI Coach on your losses';
}

function lossesWord(count: number): string {
  return `${count.toLocaleString()} loss${count === 1 ? '' : 'es'}`;
}

/** "The 10 newest of 19 losses, as short summaries." for a saved review. */
export function savedScopeText(review: Pick<AiLossesReview, 'scope'>): string | null {
  const sent = review.scope?.losses_sent ?? review.scope?.game_ids?.length;
  const total = review.scope?.losses_total;
  if (!sent) return null;
  if (total && total > sent) return `The ${sent} newest of ${lossesWord(total)}, as short summaries.`;
  return `Your ${lossesWord(sent)}, as short summaries.`;
}

/** The cost line before the click: the money, then what is sent and where. */
export function lossesCostText(estimate: AiReviewEstimate): { money: string; detail: string } {
  const sent = estimate.losses?.losses_sent ?? 0;
  const what = sent
    ? `short summaries of your ${sent} newest ${sent === 1 ? 'loss' : 'losses'}`
    : 'short summaries of your losses';
  const where = `${estimate.provider_label ?? 'your AI provider'}${estimate.model ? ` (${estimate.model})` : ''}`;
  const size = Math.round(estimate.input_tokens).toLocaleString();
  let detail: string;
  if (estimate.local) {
    detail = ` Sends ${what}, about ${size} tokens, to ${where} at ${estimate.destination ?? 'your configured server'}. This may take a few minutes.`;
  } else if (!estimate.cost.priced) {
    detail = ` Sends ${what} to ${where}, billed to your key; no price found for this model. Unpriced requests won’t count toward an optional spending limit.`;
  } else {
    detail = ` Sends ${what}, about ${size} tokens, to ${where}, billed to your key.`;
  }
  return { money: costMoney(estimate), detail };
}

/** The cost of asking again, beside a saved answer: "about 0.1¢ (about 1,800 tokens to OpenAI, gpt-6-luna)". */
export function lookAgainText(estimate: AiReviewEstimate): string {
  const size = Math.round(estimate.input_tokens).toLocaleString();
  const where = `${estimate.provider_label ?? 'your AI provider'}${estimate.model ? `, ${estimate.model}` : ''}`;
  const cost = estimate.cost;
  if (estimate.local || cost.local)
    return `${LOCAL_COST_TEXT.toLowerCase()} (about ${size} tokens to ${where} at ${estimate.destination ?? 'your configured server'})`;
  if (!cost.priced || cost.about_usd == null)
    return `about ${size} tokens to ${where}; no price found for this model. Unpriced requests won’t count toward an optional spending limit`;
  return `${formatCost(cost.about_usd, { atMost: cost.at_most_usd, freeTier: cost.free_tier })} (about ${size} tokens to ${where})`;
}

/** An opponent deck the deck page's review can be narrowed to. */
export interface LossesOpponent {
  /** An archetype group by its name, or (from a tracker without groups) an exact name. */
  kind: 'group' | 'name';
  value: string;
  losses: number;
}

/**
 * The deck page's choices besides Every opponent: the opponent decks of its
 * Matchups rows with 3 or more losses, by archetype group as the grid groups
 * them (an exact name when the tracker sends no groups), most losses first.
 */
export function lossOpponents(
  rows: readonly MatchupRow[],
  decks: readonly MatchupDeckInfo[] | undefined,
): LossesOpponent[] {
  const groupOf = new Map((decks ?? []).map((deck) => [deck.opponent_deck, deck.group]));
  const found = new Map<string, LossesOpponent & { games: number }>();
  for (const row of rows) {
    if (!row.opponent_deck) continue;
    const group = groupOf.get(row.opponent_deck);
    const kind: LossesOpponent['kind'] = group ? 'group' : 'name';
    const value = group ?? row.opponent_deck;
    const key = `${kind}\u0000${value.toLocaleLowerCase()}`;
    const entry = found.get(key) ?? { kind, value, losses: 0, games: 0 };
    entry.losses += row.losses;
    entry.games += row.games;
    found.set(key, entry);
  }
  return [...found.values()]
    .filter((entry) => entry.losses >= MIN_LOSSES)
    .sort((a, b) => b.losses - a.losses || b.games - a.games || a.value.localeCompare(b.value))
    .map(({ kind, value, losses }) => ({ kind, value, losses }));
}

/** The pattern kinds' labels on their tags. */
export const KIND_LABELS: Record<string, string> = {
  play: 'Play',
  deck: 'Deck',
  matchup: 'Matchup',
  luck: 'Luck',
};

/** The y-axis top of the lands chart: a round number above every bar and mark. */
export function chartTop(cards: readonly LossCard[]): number {
  let top = 1;
  for (const card of cards) {
    const bar = landBar(card.game);
    if (bar) top = Math.max(top, bar.seen, bar.expected);
  }
  return Math.max(4, Math.ceil(top / 2) * 2);
}
