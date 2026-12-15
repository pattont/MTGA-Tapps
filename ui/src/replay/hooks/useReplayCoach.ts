import { useEffect, useState } from 'react';
import { readCoachStart } from '../../ai/coachStart';
import type { AiReviewMoment } from '../../api';
import { usePageVisible } from '../../usePageVisible';

const EMPTY: AiReviewMoment[] = [];

/** Read the newest saved review only. Returning from Game Detail can bring a new review or a changed AI switch. */
export function useReplayCoach(gameId: string, wide: boolean): AiReviewMoment[] {
  const visible = usePageVisible();
  const [saved, setSaved] = useState<{ gameId: string; moments: AiReviewMoment[] } | null>(null);
  useEffect(() => {
    if (!visible || !wide) return;
    let current = true;
    void readCoachStart(gameId).then((start) => {
      if (!current) return;
      const review = start?.status.enabled && start.reviews.ready ? start.reviews.reviews[0] : null;
      setSaved({ gameId, moments: review?.reply?.moments ?? EMPTY });
    });
    return () => {
      current = false;
    };
  }, [gameId, visible, wide]);
  return wide && saved?.gameId === gameId ? saved.moments : EMPTY;
}
