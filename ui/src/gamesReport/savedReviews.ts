/**
 * The picked games' saved AI Coach answers, for the selected-games report:
 * one local read a game (`GET /api/ai-review?kind=game`, never a request to an
 * AI provider), a few at a time, each given up after a short time. Any
 * failure is none: the route answers 403 while Settings → AI or Game review
 * is off, 404 from a tracker without it.
 */
import { fetchGameReviews } from '../ai/aiApi';
import type { AiSavedReview } from '../api';

/** How long one game's read may take before the report goes without its answer. */
export const REVIEW_READ_TIMEOUT_MS = 4000;
/** Games read at once. */
export const REVIEW_READS_AT_ONCE = 4;

/** One game's newest usable saved answer, or null. */
async function readOne(gameId: string, outer: AbortSignal): Promise<AiSavedReview | null> {
  if (outer.aborted) return null;
  const controller = new AbortController();
  const stop = () => controller.abort();
  outer.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, REVIEW_READ_TIMEOUT_MS);
  try {
    const body = await fetchGameReviews(gameId, controller.signal);
    const review = Array.isArray(body?.reviews) ? body.reviews[0] : undefined;
    if (!review || review.kind !== 'game') return null;
    const usable = review.status === 'structured' ? Boolean(review.reply) : Boolean(String(review.text ?? '').trim());
    return usable ? review : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    outer.removeEventListener('abort', stop);
  }
}

/** Every picked game's saved answer, by game id; a game without one is left out. Never rejects. */
export async function readSavedReviews(gameIds: string[], signal: AbortSignal): Promise<Record<string, AiSavedReview>> {
  const found: Record<string, AiSavedReview> = {};
  for (let start = 0; start < gameIds.length && !signal.aborted; start += REVIEW_READS_AT_ONCE) {
    const slice = gameIds.slice(start, start + REVIEW_READS_AT_ONCE);
    const answers = await Promise.all(slice.map((gameId) => readOne(gameId, signal)));
    answers.forEach((review, index) => {
      if (review) found[slice[index]] = review;
    });
  }
  return found;
}
