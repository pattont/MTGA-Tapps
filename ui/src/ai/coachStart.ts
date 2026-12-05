import type { AiGameReviews, AiReviewStatus } from '../api';
import { fetchGameReviews, fetchReviewStatus } from './aiApi';

/** The switches and the game's saved answers, already read by the host (the Review page's Game details). */
export interface CoachStart {
  status: AiReviewStatus;
  reviews: AiGameReviews;
}

/** The AI Coach's first reads for a game; null while Game review is off or the tracker has no AI Coach. */
export async function readCoachStart(gameId: string): Promise<CoachStart | null> {
  try {
    const status = await fetchReviewStatus();
    if (!status?.features?.game) return null;
    const reviews = await fetchGameReviews(gameId).catch((): AiGameReviews => ({ ready: false, reviews: [] }));
    return { status, reviews };
  } catch {
    return null;
  }
}
