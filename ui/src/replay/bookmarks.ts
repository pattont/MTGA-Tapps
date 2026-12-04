/**
 * Replay bookmarks over a stream (pure): the anchor of a moment as the server
 * stores it, and where each bookmark sits on the scrub bar. The anchor is the
 * nearest `row_id` at or before the moment plus the events after that row's
 * first event (docs/REPLAY_FORMAT.md, Bookmarks); `scrub.momentSeq` reads it back.
 */
import type { BookmarkAnchor, ReplayBookmark } from '../bookmarks';
import { indexAtSeq } from './reducer';
import { fractionOfIndex, momentSeq, openingEndIndex } from './scrub';
import type { ReplayStream } from './types';

/** The moment at an event index, as `POST /api/replay-bookmarks` takes it. */
export function anchorAt(stream: ReplayStream, index: number): BookmarkAnchor {
  const events = stream.events;
  const at = Math.max(0, Math.min(events.length - 1, index));
  const event = events[at];
  const turn = event?.turn ?? null;
  const t = event ? Math.round(event.t * 1000) / 1000 : null;
  for (let j = at; j >= 0; j -= 1) {
    const row = events[j].row_id;
    if (row === null || row === undefined) continue;
    const first = events.findIndex((entry) => entry.row_id === row);
    return { row_id: row, step: at - first, turn: turn || null, t };
  }
  return { row_id: null, step: 0, turn: turn || null, t };
}

export interface PinPlacement {
  bookmark: ReplayBookmark;
  seq: number;
  index: number;
  /** Where on the scrub bar, 0..1 (the bar starts at the first turn header). */
  fraction: number;
  /** How its hover note lines up: from the pin near the bar's ends, centred elsewhere. */
  align: 'start' | 'center' | 'end';
}

/** Bookmarks placed on the scrub bar, in game order; one whose moment is not in the stream opens at its turn, else the start. */
export function pinPlacements(stream: ReplayStream, bookmarks: readonly ReplayBookmark[]): PinPlacement[] {
  const events = stream.events;
  if (!events.length) return [];
  const first = openingEndIndex(events);
  const total = events.length - first;
  return bookmarks
    .map((bookmark) => {
      const seq = momentSeq(stream, { row: bookmark.row_id, step: bookmark.step, turn: bookmark.turn }) ?? events[first].seq;
      const index = Math.max(first, indexAtSeq(events, seq));
      const fraction = fractionOfIndex(index - first, total);
      const align: PinPlacement['align'] = fraction < 0.12 ? 'start' : fraction > 0.88 ? 'end' : 'center';
      return { bookmark, seq: events[index].seq, index, fraction, align };
    })
    .sort((a, b) => a.index - b.index || a.bookmark.id - b.bookmark.id);
}

/** The bookmark before (-1) or after (+1) an event index, or null. */
export function neighbourPin(pins: readonly PinPlacement[], index: number, direction: -1 | 1): PinPlacement | null {
  if (direction > 0) return pins.find((pin) => pin.index > index) ?? null;
  for (let i = pins.length - 1; i >= 0; i -= 1) if (pins[i].index < index) return pins[i];
  return null;
}

/** The bookmark at exactly this event index, if any. */
export function pinAt(pins: readonly PinPlacement[], index: number): PinPlacement | null {
  return pins.find((pin) => pin.index === index) ?? null;
}
