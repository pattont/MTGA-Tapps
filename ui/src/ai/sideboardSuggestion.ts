/**
 * The AI sideboard suggestion's pure parts: the plan it saves as (the body
 * for `POST /api/sideboard-plans`), the comparison with the player's last
 * boarded game, the confidence line (from the evidence sent, never from the
 * model) and the cost line before the click.
 */
import type { AiReviewEstimate, AiSideboardReply, AiSideboardScope, AiSwapLine } from '../api';
import { formatDate } from '../format';
import type { PlanLine, PlanSave, SideboardDecklist } from '../sideboardApi';
import type { BoardedGame, PlanDraft } from '../sideboardGuide';
import { combinedPlan } from './combinedPlan';
import { LOCAL_COST_TEXT, formatCost } from './aiCost';

/** `sideboard_plans.MAX_NOTE_LENGTH`: the longest note a plan keeps. */
export const MAX_NOTE_LENGTH = 2000;
export const SUGGESTED_PREFIX = 'Suggested by AI';

export function trimTo(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > limit * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * The note a used suggestion is saved with: "Suggested by AI, <date>." first,
 * then its summary, play/draw line and the cards to watch for, then the player's
 * earlier note (unless that was a suggestion too), all within the plan's limit.
 */
export function suggestedNote(reply: AiSideboardReply, createdAt: string, earlierNote?: string | null): string {
  const parts = [`${SUGGESTED_PREFIX}, ${formatDate(createdAt)}.`];
  const combined = combinedPlan(reply);
  const add = (label: string, plan?: AiSideboardReply) => {
    if (plan && !plan.dropped?.length && plan.in_total === plan.out_total) {
      const lines = (side: AiSwapLine[]) => side.map((c) => c.count + ' ' + c.card).join(', ');
      parts.push(label + ' — in ' + lines(plan.in) + '. Out ' + lines(plan.out) + '.');
    }
  };
  if (combined) add('Play and draw', combined.shared);
  else {
    add('Play', reply.on_play);
    add('Draw', reply.on_draw);
  }
  if (reply.summary) parts.push(reply.summary);
  if (reply.on_play_vs_draw) parts.push(reply.on_play_vs_draw);
  if (combined?.shared.summary) parts.push(combined.shared.summary);
  if (combined?.shared.on_play_vs_draw) parts.push(combined.shared.on_play_vs_draw);
  // Between games the overlay has little room: the cards to watch for by name
  // (a note without a card keeps its words).
  const watch = reply.watch_for
    .map((item) => (item.card ?? item.why ?? '').trim().replace(/[.!?]+$/u, ''))
    .filter(Boolean);
  if (watch.length) parts.push(`Watch for: ${watch.join('; ')}.`);
  let note = parts.join(' ');
  const earlier = (earlierNote ?? '').trim();
  if (earlier && !earlier.startsWith(SUGGESTED_PREFIX)) note = `${note}\n\nYour earlier note: ${earlier}`;
  return trimTo(note, MAX_NOTE_LENGTH);
}

function planLines(lines: readonly AiSwapLine[], pool: SideboardDecklist['main']): PlanLine[] {
  return lines.map((line) => ({
    name: line.card,
    quantity: line.count,
    arena_id: pool.find((card) => card.name === line.card)?.arena_id ?? null,
  }));
}

/** "Edit first": the suggestion as a draft for the plan editor. Every checked line is kept as it is. */
export function draftFromSuggestion(
  reply: AiSideboardReply,
  decklist: SideboardDecklist,
  createdAt: string,
  earlierNote?: string | null,
): PlanDraft {
  return {
    in: planLines(reply.in, decklist.sideboard),
    out: planLines(reply.out, decklist.main),
    note: suggestedNote(reply, createdAt, earlierNote),
  };
}

/** "Use as my plan": the body for `POST /api/sideboard-plans`. */
export function planFromSuggestion(
  reply: AiSideboardReply,
  decklist: SideboardDecklist,
  context: { deck: string; deckId: string | null; opponent: string; createdAt: string; earlierNote?: string | null },
): PlanSave {
  const draft = draftFromSuggestion(reply, decklist, context.createdAt, context.earlierNote);
  return {
    deck: context.deck,
    deck_id: context.deckId,
    opponent: context.opponent,
    kind: 'group',
    side: 'any',
    note: draft.note,
    base_main_count: decklist.main_count || null,
    decklist_digest: decklist.digest,
    cards_in: draft.in,
    cards_out: draft.out,
  };
}

/** The saved plan already holds exactly the suggestion's lines. */
export function planMatches(
  plan: { cards_in: readonly PlanLine[]; cards_out: readonly PlanLine[] } | null,
  reply: Pick<AiSideboardReply, 'in' | 'out'>,
): boolean {
  if (!plan) return false;
  const same = (lines: readonly PlanLine[], wanted: readonly AiSwapLine[]) =>
    lines.length === wanted.length &&
    wanted.every((line) => lines.some((have) => have.name === line.card && have.quantity === line.count));
  return same(plan.cards_in, reply.in) && same(plan.cards_out, reply.out);
}

/** The main deck's size after the suggested swaps; `balanced` when in equals out. */
export function cardsAfter(mainCount: number, reply: Pick<AiSideboardReply, 'in_total' | 'out_total'>) {
  return {
    total: mainCount + reply.in_total - reply.out_total,
    balanced: reply.in_total === reply.out_total,
  };
}

function countText(lines: readonly { name: string; quantity: number }[]): string {
  const parts = lines.map((line) => `${line.quantity} ${line.name}`);
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function shortDate(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return ` on ${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
}

interface Side {
  both: { name: string; quantity: number }[];
  yours: { name: string; quantity: number }[];
  theirs: { name: string; quantity: number }[];
}

function compare(suggested: readonly AiSwapLine[], made: readonly { name: string; quantity: number }[]): Side {
  const key = (name: string) => name.toLowerCase();
  const mine = new Map(made.map((line) => [key(line.name), line]));
  const theirs = new Map(suggested.map((line) => [key(line.card), line]));
  return {
    both: suggested
      .filter((line) => mine.has(key(line.card)))
      .map((line) => ({ name: line.card, quantity: Math.min(line.count, mine.get(key(line.card))!.quantity) })),
    yours: made
      .map((l) => ({ ...l, quantity: l.quantity - (theirs.get(key(l.name))?.count ?? 0) }))
      .filter((l) => l.quantity > 0),
    theirs: suggested
      .map((l) => ({ name: l.card, quantity: l.count - (mine.get(key(l.card))?.quantity ?? 0) }))
      .filter((l) => l.quantity > 0),
  };
}

/**
 * The suggestion against the player's last boarded game, as one line:
 * "Compared with your game 2 on 30 Nov: both bring in 2 Duress. You also
 * took out 2 Cut Down; this plan does not. This plan also brings in 1 Opt."
 * Null without a boarded game.
 */
export function suggestionDiff(reply: Pick<AiSideboardReply, 'in' | 'out'>, last: BoardedGame | null): string | null {
  if (!last) return null;
  const head = `Compared with your game ${last.number ?? 2}${shortDate(last.date)}`;
  const cardsIn = compare(reply.in, last.in);
  const cardsOut = compare(reply.out, last.out);
  if (!cardsIn.yours.length && !cardsIn.theirs.length && !cardsOut.yours.length && !cardsOut.theirs.length) {
    return `${head}: the same swaps.`;
  }
  const sentences: string[] = [];
  const both = [
    cardsIn.both.length ? `bring in ${countText(cardsIn.both)}` : '',
    cardsOut.both.length ? `take out ${countText(cardsOut.both)}` : '',
  ].filter(Boolean);
  sentences.push(both.length ? `${head}: both ${both.join(' and ')}.` : `${head}: no swap in common.`);
  const yours = [
    cardsIn.yours.length ? `brought in ${countText(cardsIn.yours)}` : '',
    cardsOut.yours.length ? `took out ${countText(cardsOut.yours)}` : '',
  ].filter(Boolean);
  if (yours.length) sentences.push(`You also ${yours.join(' and ')}; this plan does not.`);
  const theirs = [
    cardsIn.theirs.length ? `brings in ${countText(cardsIn.theirs)}` : '',
    cardsOut.theirs.length ? `takes out ${countText(cardsOut.theirs)}` : '',
  ].filter(Boolean);
  if (theirs.length) sentences.push(`This plan also ${theirs.join(' and ')}.`);
  return sentences.join(' ');
}

export type ConfidenceLevel = 'low' | 'medium' | 'high';

function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

/**
 * How far the evidence sent goes, never the model's own say: Best-of-3
 * matches with this deck, games against the opponent deck, its cards seen.
 */
export function confidenceOf(scope: AiSideboardScope | null | undefined): { level: ConfidenceLevel; text: string } {
  const matches = scope?.bo3_matches ?? 0;
  const games = scope?.games ?? 0;
  const cards = scope?.cards_seen ?? 0;
  const level: ConfidenceLevel = matches >= 8 && games >= 15 ? 'high' : matches >= 3 || games >= 10 ? 'medium' : 'low';

  return {
    level,
    text: `${plural(matches, 'match', 'matches')} with this deck, ${plural(games, 'game', 'games')} against them, ${scope?.cards_sent == null ? '' : scope.cards_sent + ' of '}${plural(cards, 'card', 'cards')} of theirs seen`,
  };
}

export const CONFIDENCE_WIDTH: Record<ConfidenceLevel, string> = { low: '30%', medium: '60%', high: '90%' };

/** The two halves of a summary: its first sentence (bold on the card) and the rest. */
export function splitSummary(summary: string): [string, string] {
  const match = /^(.+?[.!?])\s+(.+)$/su.exec(summary.trim());
  return match ? [match[1], match[2]] : [summary.trim(), ''];
}

/** Keep the quote visible and put the evidence breakdown with the exact preview. */
export function sideboardCostText(estimate: AiReviewEstimate) {
  const tokens = `≈${Math.round(estimate.input_tokens).toLocaleString()} tokens`;
  const model = [estimate.provider_label, estimate.model, tokens].filter(Boolean).join(' · ');
  const cost = estimate.cost;
  if (estimate.local || cost.local) {
    return {
      money: LOCAL_COST_TEXT,
      model,
      notice: `Runs at ${estimate.destination ?? 'your configured server'}. May take a few minutes.`,
    };
  }
  if (!cost.priced || cost.about_usd == null) {
    return {
      money: 'No price found for this model',
      model,
      notice: 'Unpriced requests won’t count toward an optional spending limit.',
    };
  }
  const money = formatCost(cost.about_usd, { atMost: cost.at_most_usd, freeTier: cost.free_tier });
  return {
    money: `${money.charAt(0).toUpperCase()}${money.slice(1)}`,
    model,
    billing: 'Billed to your key',
  };
}

export function sideboardPreviewText(estimate: AiReviewEstimate, notes: boolean) {
  const seen = estimate.evidence?.cards_seen;
  const sent = estimate.evidence?.cards_sent;
  const count = seen == null ? '' : `${sent != null && sent < seen ? sent.toLocaleString() + ' of ' : ''}${seen.toLocaleString()} `;
  const cards = `${count}opponent ${seen === 1 ? 'card' : 'cards'}`;
  const items = ['your deck', 'sideboard', cards, 'swaps'];
  if (notes) items.push('saved plan note');
  const list = new Intl.ListFormat('en').format(items);
  return `This request includes ${list}. Check for personal details before sending to ${estimate.provider_label ?? 'your AI provider'}.`;
}

/** A card name as the tracker keys its images (no trailing "(Type)"). */
export function imageKey(name: string): string {
  return name.replace(/\s+\([^()]*\)$/u, '').trim();
}

export function needsEdit(reply: AiSideboardReply, deck: SideboardDecklist, stale = false) {
  const valid = (lines: AiSwapLine[], pool: SideboardDecklist['main']) =>
    lines.every((l) => l.count > 0 && pool.some((c) => c.name === l.card && c.quantity >= l.count));
  return (
    stale ||
    Boolean(reply.dropped?.length) ||
    reply.in_total !== reply.out_total ||
    !valid(reply.in, deck.sideboard) ||
    !valid(reply.out, deck.main)
  );
}
