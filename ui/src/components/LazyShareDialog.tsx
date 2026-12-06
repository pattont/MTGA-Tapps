import { lazy, Suspense } from 'react';
import type { GameDetail, GameShare } from '../api';
import { importOrReload } from '../staleBuild';
import { ShareErrorBoundary } from './ShareErrorBoundary';

// The Share dialog (and the replay maths it uses) loads only when it opens.
const ShareDialog = lazy(() => importOrReload(() => import('../share/ShareDialog')));

/**
 * The "Share this game" dialog, loaded on first use. A chunk that cannot load
 * calls `onFailed` and leaves the page as it was; `attempt` gives each
 * opening a fresh boundary.
 */
export function LazyShareDialog({
  attempt,
  detail,
  share,
  returnHash,
  returnFocus,
  onReady,
  onClose,
  onFailed,
}: {
  attempt: number;
  detail: GameDetail;
  share: Promise<GameShare | null>;
  returnHash: string;
  returnFocus: HTMLElement | null;
  onReady: () => void;
  onClose: () => void;
  onFailed: () => void;
}) {
  return (
    <ShareErrorBoundary key={attempt} onError={onFailed}>
      <Suspense fallback={null}>
        <ShareDialog
          onReady={onReady}
          share={share}
          detail={detail}
          returnHash={returnHash}
          returnFocus={returnFocus}
          onClose={onClose}
        />
      </Suspense>
    </ShareErrorBoundary>
  );
}
