import { useLayoutEffect, useRef, useState } from 'react';
import type { AiReviewMoment } from '../api';

// A jump may first open the full review or switch games. Wait for React to
// attach the exact article, since several choices can share a game and turn.
export function useDecisionFocus() {
  const [request, jump] = useState<{ moment: AiReviewMoment } | null>(null);
  const article = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!request || !article.current) return;
    article.current.focus({ preventScroll: true });
    article.current.scrollIntoView?.({ block: 'center' });
  }, [request]);
  return { article, target: request?.moment, jump };
}
