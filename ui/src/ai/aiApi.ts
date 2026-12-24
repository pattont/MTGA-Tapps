/** Settings → AI's requests: its switches, the price lookup and the usage log. */
import type {
  AiGameReviews,
  AiLossesReviews,
  AiSideboardReviews,
  AiPrices,
  AiReviewEstimate,
  AiReviewJob,
  AiReviewStatus,
  AiSettings,
  AiUsageMonth,
} from '../api';

async function jsonOrError<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `The tracker answered ${response.status}`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // keep the status message
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

function post(path: string, body: unknown): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export type AiSettingsChange = Partial<
  Pick<
    AiSettings,
    | 'enabled'
    | 'game_review'
    | 'match_review'
    | 'sideboard_plan'
    | 'losses_review'
    | 'monthly_limit_cents'
    | 'local_context_tokens'
    | 'local_timeout_seconds'
  >
>;

/** Save some of the "ai" section's keys (the master switch first of all). */
export async function saveAiSettings(change: AiSettingsChange): Promise<AiSettings> {
  const body = await jsonOrError<{ ai: AiSettings }>(await post('/api/settings/ai', change));
  return body.ai;
}

/**
 * Prices as the tracker has them now. With a model, its price is looked up
 * in the background first (a model picked in the form); `running` says to
 * ask again shortly.
 */
export async function lookupModelPrice(provider: string, model = ''): Promise<AiPrices> {
  const body = await jsonOrError<{ prices: AiPrices }>(
    await post('/api/settings/ai/prices', model ? { provider, model } : { provider }),
  );
  return body.prices;
}

/** A calendar month of AI requests ("YYYY-MM"; default this month). */
export async function fetchAiUsage(month?: string, signal?: AbortSignal): Promise<AiUsageMonth> {
  const query = month ? `?month=${encodeURIComponent(month)}` : '';
  return jsonOrError<AiUsageMonth>(await fetch(`/api/ai-usage${query}`, { signal }));
}

/** A refused AI Coach request: the route's status, code and hint. */
export class ReviewRequestError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly hint: string | null;

  constructor(status: number, message: string, code: string | null, hint: string | null) {
    super(message);
    this.status = status;
    this.code = code;
    this.hint = hint;
  }
}

async function reviewJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `The tracker answered ${response.status}`;
    let code: string | null = null;
    let hint: string | null = null;
    try {
      const body = (await response.json()) as { error?: string; error_code?: string; hint?: string };
      if (body.error) message = body.error;
      code = body.error_code ?? null;
      hint = body.hint ?? null;
    } catch {
      // keep the status message
    }
    throw new ReviewRequestError(response.status, message, code, hint);
  }
  return (await response.json()) as T;
}

/** The switches, the provider and any running job; null from a tracker without the AI Coach. */
export async function fetchReviewStatus(signal?: AbortSignal): Promise<AiReviewStatus | null> {
  const response = await fetch('/api/ai-review/status', { signal, cache: 'no-store' });
  if (response.status === 404) return null;
  return reviewJson<AiReviewStatus>(response);
}

/** A game's saved answers, newest first, with the local images of their cards. */
export async function fetchGameReviews(gameId: string, signal?: AbortSignal, kind: 'game'|'match' = 'game'): Promise<AiGameReviews> {
  const query = new URLSearchParams({ kind, game_id: gameId });
  return reviewJson<AiGameReviews>(await fetch(`/api/ai-review?${query.toString()}`, { signal, cache: 'no-store' }));
}

interface RequestOptions {
  kind?: 'match';
  history?: boolean;
  short_log?: boolean;
  include_notes?: boolean;
  estimate_id?: string;
  focus_bookmarks?: boolean;
  bookmark_notes?: boolean;
}
function reviewBody(gameId: string, question: string): { kind: 'game'; game_id: string; question?: string } {
  const trimmed = question.trim();
  return trimmed ? { kind: 'game', game_id: gameId, question: trimmed } : { kind: 'game', game_id: gameId };
}

/** What a review of this game would send and cost; the tracker makes no request for it. */
export async function estimateGameReview(
  gameId: string,
  question: string,
  signal?: AbortSignal,
  options?: RequestOptions,
): Promise<AiReviewEstimate> {
  const response = await fetch('/api/ai-review/estimate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...reviewBody(gameId, question), ...options }),
    signal,
  });
  return reviewJson<AiReviewEstimate>(response);
}

/** Exactly what would be sent. */
export async function previewGameReview(gameId: string, question: string, options?: RequestOptions): Promise<string> {
  const body = await reviewJson<{ text: string }>(
    await post('/api/ai-review/preview', { ...reviewBody(gameId, question), ...options }),
  );
  return body.text;
}

/** Start a review; the job as it starts. */
export async function startGameReview(
  gameId: string,
  question: string,
  options?: RequestOptions,
): Promise<AiReviewJob> {
  return reviewJson<AiReviewJob>(await post('/api/ai-review/start', { ...reviewBody(gameId, question), ...options }));
}

export async function fetchReviewJob(jobId: string, signal?: AbortSignal): Promise<AiReviewJob | null> {
  const response = await fetch(`/api/ai-review/job?id=${encodeURIComponent(jobId)}`, { signal, cache: 'no-store' });
  if (response.status === 404) return null;
  return reviewJson<AiReviewJob>(response);
}

export async function cancelReviewJob(jobId: string): Promise<boolean> {
  const body = await reviewJson<{ cancelled: boolean }>(await post('/api/ai-review/cancel', { job: jobId }));
  return body.cancelled;
}

/** Delete saved answers: one, a kind's, or all. The saved counts after. */
export async function removeReviews(
  target: { id: number } | { kind: string } | { all: true },
): Promise<Record<string, number>> {
  const body = await reviewJson<{ removed: number; counts: Record<string, number> }>(
    await post('/api/ai-review/remove', target),
  );
  return body.counts;
}

/** What a sideboard suggestion is about: one of your decks against an opponent group or exact name. */
export type SideboardTarget = RequestOptions &
  ({ deck: string; group: string } | { deck: string; opponent_deck: string });

function sideboardBody(target: SideboardTarget) {
  return { kind: 'sideboard', ...target };
}

/** The suggested plans for a deck against a group, newest first, each marked stale or not. */
export async function fetchSideboardSuggestions(
  deck: string,
  group: string,
  signal?: AbortSignal,
): Promise<AiSideboardReviews> {
  const query = new URLSearchParams({ kind: 'sideboard', deck, group });
  return reviewJson<AiSideboardReviews>(
    await fetch(`/api/ai-review?${query.toString()}`, { signal, cache: 'no-store' }),
  );
}

/** What a suggestion would send and cost; the tracker makes no request for it. */
export async function estimateSideboard(target: SideboardTarget, signal?: AbortSignal): Promise<AiReviewEstimate> {
  const response = await fetch('/api/ai-review/estimate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sideboardBody(target)),
    signal,
  });
  return reviewJson<AiReviewEstimate>(response);
}

export async function previewSideboard(target: SideboardTarget): Promise<string> {
  const body = await reviewJson<{ text: string }>(await post('/api/ai-review/preview', sideboardBody(target)));
  return body.text;
}

export async function startSideboard(target: SideboardTarget): Promise<AiReviewJob> {
  return reviewJson<AiReviewJob>(await post('/api/ai-review/start', sideboardBody(target)));
}

/** What a losses review reads: one of your decks, against every opponent or one opponent deck. */
export interface LossesTarget extends RequestOptions {
  filters?: import('../api').CoachFilters;
  deck: string;
  /** An archetype group by its name, or an exact opponent deck name; neither for every opponent. */
  group?: string;
  opponent_deck?: string;
}

function lossesBody(target: LossesTarget, n: number) {
  return { kind: 'losses', ...target, n };
}

/** The losses reviews for a deck (and opponent deck), newest first, with the losses they read. */
export async function fetchLossesReviews(target: LossesTarget, signal?: AbortSignal): Promise<AiLossesReviews> {
  const query = new URLSearchParams({ kind: 'losses', deck: target.deck });
  if (target.group) query.set('group', target.group);
  else if (target.opponent_deck) query.set('opponent_deck', target.opponent_deck);
  return reviewJson<AiLossesReviews>(await fetch(`/api/ai-review?${query.toString()}`, { signal, cache: 'no-store' }));
}

/** What a losses review would send and cost; the tracker makes no request for it. */
export async function estimateLosses(target: LossesTarget, n: number, signal?: AbortSignal): Promise<AiReviewEstimate> {
  const response = await fetch('/api/ai-review/estimate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(lossesBody(target, n)),
    signal,
  });
  return reviewJson<AiReviewEstimate>(response);
}

export async function previewLosses(target: LossesTarget, n: number): Promise<string> {
  const body = await reviewJson<{ text: string }>(await post('/api/ai-review/preview', lossesBody(target, n)));
  return body.text;
}

export async function startLosses(target: LossesTarget, n: number): Promise<AiReviewJob> {
  return reviewJson<AiReviewJob>(await post('/api/ai-review/start', lossesBody(target, n)));
}
