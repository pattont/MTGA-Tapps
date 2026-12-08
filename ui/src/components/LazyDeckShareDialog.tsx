import { lazy, Suspense } from 'react';
import type { DeckDetail, DeckShare, SnapshotFilters } from '../api';
import { importOrReload } from '../staleBuild';
import { ShareErrorBoundary } from './ShareErrorBoundary';

// The deck Share dialog (with the picture composer) loads only when it opens.
const DeckShareDialog = lazy(() => importOrReload(() => import('../deckShare/DeckShareDialog')));

/**
 * The "Share this deck" dialog, loaded on first use. A chunk that cannot load
 * calls `onFailed` and leaves the page as it was; `attempt` gives each
 * opening a fresh boundary.
 */
export function LazyDeckShareDialog({
  attempt,
  detail,
  filters,
  share,
  returnFocus,
  onReady,
  onClose,
  onFailed,
  onOpenReport,
}: {
  attempt: number;
  detail: DeckDetail;
  filters: SnapshotFilters;
  share: Promise<DeckShare | null>;
  returnFocus: HTMLElement | null;
  onReady: () => void;
  onClose: () => void;
  onFailed: () => void;
  onOpenReport: () => void;
}) {
  return (
    <ShareErrorBoundary key={attempt} onError={onFailed}>
      <Suspense fallback={null}>
        <DeckShareDialog
          onReady={onReady}
          detail={detail}
          filters={filters}
          share={share}
          returnFocus={returnFocus}
          onClose={onClose}
          onOpenReport={onOpenReport}
        />
      </Suspense>
    </ShareErrorBoundary>
  );
}
