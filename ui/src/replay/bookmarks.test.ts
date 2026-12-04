import { describe, expect, it } from 'vitest';
import type { ReplayBookmark } from '../bookmarks';
import { anchorAt, neighbourPin, pinAt, pinPlacements } from './bookmarks';
import { makeSampleStream } from './fixtures/sampleStream';
import { initialSeq, momentSeq, openingEndIndex, openingEndSeq } from './scrub';

const base = makeSampleStream();
// From event 4 on, rows of two events where the turn allows (a cast is a move
// and a stack push, never across a turn header); none before.
let nextRow = 100;
const stream = {
  ...base,
  events: base.events.map((event, i, all) => {
    if (i < 4) return { ...event, row_id: null };
    const pairs = i % 2 === 1 && i > 4 && all[i - 1].turn === event.turn && all[i].kind !== 'turn';
    return { ...event, row_id: pairs ? nextRow - 1 : nextRow++ };
  }),
};
const FIRST = openingEndIndex(stream.events);
// An event that shares its row with the one before it.
const SECOND = stream.events.findIndex((event, i) => i > FIRST + 2 && event.row_id === stream.events[i - 1].row_id);

function mark(id: number, anchor: Partial<ReplayBookmark>): ReplayBookmark {
  return { id, game_id: 'g1', row_id: null, step: 0, turn: null, t: null, note: null, created_at: '2026-12-02T20:00:00', ...anchor };
}

describe('bookmark anchors', () => {
  it('names every moment exactly: the nearest row and the events after its first', () => {
    const first = openingEndIndex(stream.events);
    for (let index = first; index < stream.events.length; index += 1) {
      const anchor = anchorAt(stream, index);
      expect(anchor.turn).toBe(stream.events[index].turn || null);
      expect(anchor.t).toBe(stream.events[index].t);
      const seq = momentSeq(stream, { row: anchor.row_id, step: anchor.step, turn: anchor.turn });
      expect(seq).toBe(stream.events[index].seq);
    }
    // The second event of a row is one step past the first.
    const row = stream.events[SECOND].row_id;
    expect(anchorAt(stream, SECOND)).toMatchObject({ row_id: row, step: 1 });
    expect(anchorAt(stream, SECOND - 1)).toMatchObject({ row_id: row, step: 0 });
  });

  it('takes the row before a moment that has none of its own (a synthesized finish)', () => {
    const last = stream.events.length - 1;
    const finished = { ...stream, events: stream.events.map((event, i) => (i === last ? { ...event, row_id: null } : event)) };
    const anchor = anchorAt(finished, last);
    expect(anchor.row_id).toBe(stream.events[last - 1].row_id);
    expect(momentSeq(finished, { row: anchor.row_id, step: anchor.step, turn: anchor.turn })).toBe(stream.events[last].seq);
  });

  it('has no row before the first one, and keeps the turn', () => {
    expect(anchorAt(stream, 0)).toMatchObject({ row_id: null, step: 0 });
  });
});

describe('opening a bookmark', () => {
  it('opens at its turn when the row is gone, and never steps past the turn', () => {
    const turn = stream.turns[1];
    expect(momentSeq(stream, { row: 999, step: 3, turn: turn.turn })).toBe(turn.first_seq);
    expect(momentSeq(stream, { row: null, turn: turn.turn })).toBe(turn.first_seq);
    expect(momentSeq(stream, { row: 999, turn: 77 })).toBeNull();
    // A rebuilt stream with fewer events for the row: the step stops at the turn's last event.
    const firstOfTurn = stream.events.findIndex((event) => event.seq === turn.first_seq);
    const row = stream.events[firstOfTurn].row_id!;
    const lastOfTurn = stream.events.findLastIndex((event) => event.turn === turn.turn);
    expect(momentSeq(stream, { row, step: 500 })).toBe(stream.events[lastOfTurn].seq);
  });

  it('is what a deep link with step and turn opens', () => {
    const row = stream.events[SECOND].row_id!;
    expect(initialSeq(stream, null, row, { step: 1 })).toBe(stream.events[SECOND].seq);
    expect(initialSeq(stream, 2, row, { step: 1 })).toBe(2);
    expect(initialSeq(stream, null, null, { turn: stream.turns[2].turn })).toBe(stream.turns[2].first_seq);
    expect(initialSeq(stream, null, 999, { turn: 77 })).toBe(openingEndSeq(stream));
  });
});

describe('pins on the scrub bar', () => {
  const first = openingEndIndex(stream.events);
  const end = stream.events.length - 1;
  const pins = pinPlacements(stream, [
    mark(2, { ...anchorAt(stream, end), note: 'Last' }),
    mark(1, { ...anchorAt(stream, first) }),
    mark(3, { ...anchorAt(stream, SECOND) }),
    mark(4, { row_id: 999, turn: 77 }),
  ]);

  it('places each at its moment, in game order, its note lined up inside the bar', () => {
    expect(pins.map((pin) => pin.bookmark.id)).toEqual([1, 4, 3, 2]);
    expect(pins[0]).toMatchObject({ index: first, fraction: 0, align: 'start' });
    expect(pins[3]).toMatchObject({ index: end, fraction: 1, align: 'end' });
    expect(pins[2].index).toBe(SECOND);
    // A moment the stream does not have sits where playback begins.
    expect(pins[1].index).toBe(first);
  });

  it('finds the previous and next bookmark from a position', () => {
    expect(neighbourPin(pins, SECOND, 1)?.bookmark.id).toBe(2);
    expect(neighbourPin(pins, SECOND, -1)?.index).toBe(first);
    expect(neighbourPin(pins, end, 1)).toBeNull();
    expect(neighbourPin(pins, first, -1)).toBeNull();
    expect(pinAt(pins, SECOND)?.bookmark.id).toBe(3);
    expect(pinAt(pins, SECOND + 1)).toBeNull();
  });
});
