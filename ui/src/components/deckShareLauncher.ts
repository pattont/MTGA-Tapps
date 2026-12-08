/**
 * Opening the "Share this deck" dialog from the deck page: the picture's list
 * (`/api/deck/share`) is asked for as it opens, with the game Share dialog's
 * time limit, and the dialog itself (`LazyDeckShareDialog`) loads only then.
 */
import { fetchDeckShare, type DeckShare, type SnapshotFilters } from '../api';
import { SHARE_EXTRAS_TIMEOUT_MS } from './shareLauncher';

/** The deck's list for the picture; a failure or a slow answer is null (the dialog says there is no picture). */
export function deckShareExtrasOf(deckName: string, filters: SnapshotFilters): Promise<DeckShare | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), SHARE_EXTRAS_TIMEOUT_MS);
  return fetchDeckShare(deckName, filters, controller.signal)
    .catch(() => null)
    .finally(() => window.clearTimeout(timer));
}
