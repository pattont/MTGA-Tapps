import type { MouseEvent } from 'react';
import { MATCHUP_ROUTE_PREFIX } from './routes';

/**
 * Where a page lands when the browser's Back button returns to it: the
 * section a link was followed from (the Overview's Opponents, the deck page's
 * Matchups). It rides on that history entry's state, so it belongs to that
 * entry alone, and is read once.
 */
const STATE_KEY = 'tappsReturnSection';

function currentState(): Record<string, unknown> {
  const state: unknown = window.history.state;
  return state !== null && typeof state === 'object' ? { ...(state as Record<string, unknown>) } : {};
}

/** A left click without a modifier key: the link opens here, not in a new tab or window. */
export function isPlainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** Marks the current history entry: coming back to it lands on `sectionId`. */
export function markReturnSection(sectionId: string): void {
  try {
    window.history.replaceState({ ...currentState(), [STATE_KEY]: sectionId }, '', window.location.href);
  } catch {
    // Without the history API, Back lands where it always did.
  }
}

/** The section marked on the current history entry, cleared as it is read. */
export function takeReturnSection(): string | null {
  try {
    const state = currentState();
    const sectionId = state[STATE_KEY];
    if (typeof sectionId !== 'string' || !sectionId) {
      return null;
    }
    delete state[STATE_KEY];
    window.history.replaceState(Object.keys(state).length ? state : null, '', window.location.href);
    return sectionId;
  } catch {
    return null;
  }
}

/**
 * For a click handler around links: a plain click on a matchup link marks the
 * current entry to come back to `sectionId`.
 */
export function markReturnOnMatchupClick(event: MouseEvent, sectionId: string): void {
  const target = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (target && target.getAttribute('href')?.startsWith(MATCHUP_ROUTE_PREFIX) && isPlainClick(event)) {
    markReturnSection(sectionId);
  }
}
