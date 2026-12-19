/**
 * The AI Coach on a game: the pure parts of Game Detail's section. The
 * log lines a moment shows come from the game's own printed events, never
 * from the model; turns the model mentions become links.
 */
import type { AiGameReviewReply, AiReviewEstimate, AiReviewMoment, AiSavedReview, GameTimelineRow } from '../api';
import { LOCAL_COST_TEXT, formatCost } from './aiCost';

export const VIEW_STORAGE_KEY = 'tapps.secondOpinion.view';
export type ReviewView = 'moments' | 'written';

export const OPINION_NOTE =
  "An opinion written from the game log, not a ruling. It cannot see the opponent's hand, your library or your reasons, and it can misread a card. Check a moment in the replay before you take it as fact.";

export const LIMITS_TEXT =
  "The opponent's hand and library order. Whether a creature was tapped, unless the log says so. Why you made each play. It read card text from Arena's card database; it may still misread a rule.";

/** The view last picked (Key moments by default); storage may be unavailable. */
export function readView(): ReviewView {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === 'written' ? 'written' : 'moments';
  } catch {
    return 'moments';
  }
}

export function writeView(view: ReviewView): void {
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, view);
  } catch {
    // A private window: the choice lasts this page only.
  }
}

export interface LifePoint {
  turn: number;
  you: number;
  opp: number;
}

/** Life at the end of each turn, from the timeline's rows (turn 1 on). */
export function lifeSeries(timeline: GameTimelineRow[]): LifePoint[] {
  const byTurn = new Map<number, LifePoint>();
  let you: number | null = null;
  let opp: number | null = null;
  for (const row of timeline) {
    if (row.player_life !== null && row.player_life !== undefined) you = row.player_life;
    if (row.opponent_life !== null && row.opponent_life !== undefined) opp = row.opponent_life;
    const turn = row.turn_number;
    if (turn === null || turn === undefined || turn < 1 || you === null || opp === null) continue;
    byTurn.set(turn, { turn, you, opp });
  }
  return [...byTurn.values()].sort((a, b) => a.turn - b.turn);
}

/** The game_events id of turn N's header row (the replay's `?row=`), else its first row. */
export function turnHeaderRowId(timeline: GameTimelineRow[], turn: number): number | null {
  const header = timeline.find((row) => row.turn_number === turn && row.event_type === 'turn');
  if (header && typeof header.id === 'number') return header.id;
  const first = timeline.find((row) => row.turn_number === turn && typeof row.id === 'number');
  return first && typeof first.id === 'number' ? first.id : null;
}

/** Whose turn N was, from its header ("Turn 5 - YOUR TURN"). */
export function turnOwner(timeline: GameTimelineRow[], turn: number): 'you' | 'opponent' | null {
  const header = timeline.find((row) => row.turn_number === turn && row.event_type === 'turn');
  if (!header?.text) return null;
  return /YOUR TURN/iu.test(header.text) ? 'you' : 'opponent';
}

function ordinal(value: number): string {
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return `${value}th`;
  const suffix = { 1: 'st', 2: 'nd', 3: 'rd' }[value % 10] ?? 'th';
  return `${value}${suffix}`;
}

/** "your 3rd turn" / "opponent's 9th turn": the seat's own count of its turns. */
export function turnOwnerLabel(timeline: GameTimelineRow[], turn: number): string | null {
  const owner = turnOwner(timeline, turn);
  if (!owner) return null;
  let count = 0;
  const seen = new Set<number>();
  for (const row of timeline) {
    if (row.event_type !== 'turn' || row.turn_number === null || row.turn_number === undefined) continue;
    if (row.turn_number > turn || seen.has(row.turn_number)) continue;
    seen.add(row.turn_number);
    if (turnOwner(timeline, row.turn_number) === owner) count += 1;
  }
  return `${owner === 'you' ? 'your' : "opponent's"} ${ordinal(Math.max(1, count))} turn`;
}

function cardWords(name: string | null): string[] {
  if (!name) return [];
  const clean = name.replace(/\s+\([^()]*\)$/u, '').trim().toLocaleLowerCase();
  return [clean, ...clean.split(' // ').map((face) => face.trim())].filter(Boolean);
}

/**
 * The printed rows of the moment's turn that name its card, else the turn's
 * first rows. Never written by the model: these are the tracker's own lines.
 */
export function momentLogLines(
  timeline: GameTimelineRow[],
  moment: Pick<AiReviewMoment, 'turn' | 'card'>,
  max = 4,
): GameTimelineRow[] {
  const rows = timeline.filter((row) => row.turn_number === moment.turn && row.event_type !== 'turn');
  const words = cardWords(moment.card);
  if (words.length) {
    const naming = rows.filter((row) => {
      const text = (row.text ?? '').toLocaleLowerCase();
      return words.some((word) => text.includes(`[${word}`));
    });
    if (naming.length) return naming.slice(0, max);
  }
  return rows.slice(0, max);
}

export type TurnSegment = { kind: 'text'; text: string } | { kind: 'turn'; text: string; turn: number };

const TURN_PATTERN = /\b(?:[Tt]urn\s+(\d{1,3})|T(\d{1,3}))\b/gu;

/** Text split around "turn 13" and "T13", each a link to that turn. */
export function linkTurns(text: string): TurnSegment[] {
  const segments: TurnSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(TURN_PATTERN)) {
    const index = match.index ?? 0;
    if (index > last) segments.push({ kind: 'text', text: text.slice(last, index) });
    segments.push({ kind: 'turn', text: match[0], turn: Number(match[1] ?? match[2]) });
    last = index + match[0].length;
  }
  if (last < text.length) segments.push({ kind: 'text', text: text.slice(last) });
  return segments;
}

/** A question about the opening hand: the answer shows the hands as cards. */
export function isOpenerQuestion(question: string | null | undefined): boolean {
  return /\b(mulligan|mull|keep|kept|hand|opener|opening|seven|first\s+(?:7|six|6))\b/iu.test(question ?? '');
}

/** The card behind the verdict: the first mistake's card, else the first moment's. */
export function verdictCard(reply: AiGameReviewReply | null | undefined): string | null {
  const moments = reply?.moments ?? [];
  return (
    moments.find((moment) => moment.assessment === 'mistake' && moment.card)?.card ??
    moments.find((moment) => moment.card)?.card ??
    null
  );
}

export const CONFIDENCE_WIDTH: Record<string, string> = { high: '90%', medium: '60%', low: '30%' };

export function confidenceText(confidence: string | null | undefined): string | null {
  if (!confidence) return null;
  return `${confidence[0].toUpperCase()}${confidence.slice(1)} confidence`;
}

export interface WrittenParagraph {
  title: string;
  text: string;
}

/** The structured reply as prose (the Written view, under the verdict), what you wrote first. */
export function writtenParagraphs(reply: AiGameReviewReply, question: string | null): WrittenParagraph[] {
  const out: WrittenParagraph[] = [];
  if (question && reply.answer) out.push({ title: 'To what you wrote.', text: reply.answer });
  for (const moment of reply.moments) {
    const advice = moment.advice ? ` ${moment.advice}` : '';
    out.push({ title: `Turn ${moment.turn}: ${moment.title || 'a moment'}.`, text: `${moment.what_happened}${advice}`.trim() });
  }
  if (reply.takeaways.length) out.push({ title: 'For next time.', text: reply.takeaways.join(' ') });
  return out;
}

function tokens(value: number): string {
  return Math.round(value).toLocaleString();
}

/** "about 0.1¢ (OpenAI counted 3,512 tokens in, 1,684 out)" / "about 0.1¢ (estimated)". */
/** Which model wrote a saved answer, for the line beside its date (the cost names the provider). */
export function answeredBy(review: { model?: string | null }): string | null {
  return (review.model ?? '').trim() || null;
}

export function actualCostText(review: Pick<AiSavedReview, 'usage' | 'local' | 'provider_label'>): string | null {
  const usage = review.usage;
  if (review.local) {
    return usage?.reported && usage.input_tokens != null && usage.output_tokens != null
      ? `free, ran on this computer (${tokens(usage.input_tokens)} tokens in, ${tokens(usage.output_tokens)} out)`
      : 'free, ran on this computer';
  }
  if (!usage) return null;
  const money = usage.cost_usd != null ? formatCost(usage.cost_usd) : 'no price found';
  if (usage.reported && usage.input_tokens != null && usage.output_tokens != null) {
    return `cost ${money} (${review.provider_label} counted ${tokens(usage.input_tokens)} tokens in, ${tokens(usage.output_tokens)} out)`;
  }
  return `cost ${money} (estimated)`;
}

function capital(text: string): string {
  return text ? `${text[0].toUpperCase()}${text.slice(1)}` : text;
}

/** The money half of the cost line: "About 0.1¢, at most 0.3¢." or "Free, runs on this computer." */
export function costMoney(estimate: AiReviewEstimate): string {
  const cost = estimate.cost;
  if (estimate.local || cost.local) return `${LOCAL_COST_TEXT}.`;
  if (!cost.priced || cost.about_usd == null) {
    return `About ${tokens(estimate.input_tokens)} tokens in and up to ${tokens(estimate.max_tokens)} out.`;
  }
  return `${capital(formatCost(cost.about_usd, { atMost: cost.at_most_usd, freeTier: cost.free_tier }))}.`;
}

/** What is sent and where: the cost line's second half. */
export function costDetail(estimate: AiReviewEstimate): string {
  const size = tokens(estimate.input_tokens);
  const where = `${estimate.provider_label ?? 'your AI provider'}${estimate.model ? ` (${estimate.model})` : ''}`;
  if (estimate.local) {
    return `Sends this game's log, about ${size} tokens, to ${where} on this computer; may take a few minutes. Never your name or your opponent's.`;
  }
  if (!estimate.cost.priced) {
    return `Sends this game's log to ${where}, billed to your key; no price found for this model. Unpriced requests won’t count toward an optional spending limit. Never your name or your opponent's.`;
  }
  return `Sends this game's log, about ${size} tokens, to ${where}, billed to your key. Never your name or your opponent's.`;
}

/** A wait as "2:14". */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
