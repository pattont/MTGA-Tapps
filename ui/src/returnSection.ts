import type { MouseEvent } from 'react';

/**
 * Where a page lands when the browser's Back button returns to it: the
 * section a link was followed from (the Overview's Opponents, the deck page's
 * Matchups). It rides on that history entry's state, so it belongs to that
 * entry alone, and is read once.
 */
const STATE_KEY = 'tappsReturnSection';
const OFFSET_KEY = 'tappsReturnOffset';

function currentState(): Record<string, unknown> {
  const state: unknown = window.history.state;
  return state !== null && typeof state === 'object' ? { ...(state as Record<string, unknown>) } : {};
}

/** A left click without a modifier key: the link opens here, not in a new tab or window. */
export function isPlainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** Where to come back to: a section, and how far its top sat above the window's top. */
export interface ReturnPlace {
  sectionId: string;
  offset: number;
}

/**
 * Marks the current history entry: coming back to it lands on `sectionId`,
 * scrolled as it is now (the section's top this far above the window's top).
 */
export function markReturnSection(sectionId: string): void {
  try {
    const top = document.getElementById(sectionId)?.getBoundingClientRect().top;
    const offset = typeof top === 'number' && Number.isFinite(top) ? Math.round(-top) : 0;
    window.history.replaceState({ ...currentState(), [STATE_KEY]: sectionId, [OFFSET_KEY]: offset }, '', window.location.href);
  } catch {
    // Without the history API, Back lands where it always did.
  }
}

/** The place marked on the current history entry, cleared as it is read. */
export function takeReturnPlace(): ReturnPlace | null {
  try {
    const state = currentState();
    const sectionId = state[STATE_KEY];
    if (typeof sectionId !== 'string' || !sectionId) {
      return null;
    }
    const saved = state[OFFSET_KEY];
    delete state[STATE_KEY];
    delete state[OFFSET_KEY];
    window.history.replaceState(Object.keys(state).length ? state : null, '', window.location.href);
    return { sectionId, offset: typeof saved === 'number' && Number.isFinite(saved) ? saved : 0 };
  } catch {
    return null;
  }
}

/** The section marked on the current history entry, cleared as it is read. */
export function takeReturnSection(): string | null {
  return takeReturnPlace()?.sectionId ?? null;
}

/**
 * Scrolls `sectionId` to where it was when the link was followed: its top
 * `offset` px above the window's top. The offset is measured from the section,
 * so the page above it may have changed height meanwhile.
 */
export function scrollToReturnPlace(sectionId: string, offset: number): void {
  const section = document.getElementById(sectionId);
  if (!section) {
    return;
  }
  section.scrollIntoView?.({ block: 'start' });
  const move = section.getBoundingClientRect().top + offset;
  if (Math.abs(move) >= 1) {
    window.scrollBy?.(0, move);
  }
}

/**
 * For a click handler around links: a plain click on a link to another page
 * (an opponent deck, a player, All Games) marks the current entry to come back
 * to `sectionId`, scrolled as it is.
 */
export function markReturnOnMatchupClick(event: MouseEvent, sectionId: string): void {
  const target = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (target && target.getAttribute('href')?.startsWith('#/') && isPlainClick(event)) {
    markReturnSection(sectionId);
  }
}
