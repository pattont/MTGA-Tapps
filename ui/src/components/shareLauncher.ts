/**
 * Opening the "Share this game" dialog from a page: its extras
 * (`/api/game/share`) are asked for as it opens, with a time limit, and the
 * dialog itself (`LazyShareDialog`) loads only then. Shared by the game page
 * and the Review page.
 */
import { fetchGameShare, type GameShare } from '../api';

/** How long the dialog waits for its extras before opening with what the page already knows. */
export const SHARE_EXTRAS_TIMEOUT_MS = 4000;

/** The dialog's extras; a failure or a slow answer leaves the dialog to the page's own payload. */
export function shareExtrasOf(gameId: string): Promise<GameShare | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), SHARE_EXTRAS_TIMEOUT_MS);
  return fetchGameShare(gameId, controller.signal)
    .catch(() => null)
    .finally(() => window.clearTimeout(timer));
}
