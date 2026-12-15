import { describe, expect, it } from 'vitest';
import { makeSampleStream } from '../fixtures/sampleStream';
import { openingEndIndex } from '../scrub';
import { exportFileName } from './videoPlan';
import { clipLog, planForRange } from './videoRange';

describe('custom clips', () => {
  it('uses both selected events, even with identical timestamps, and numbers them from the first turn', () => {
    const stream = makeSampleStream();
    const first = openingEndIndex(stream.events);
    const range = { fromIndex: first + 1, toIndex: first + 2 };
    stream.events[first + 2].t = stream.events[first + 1].t;
    const plan = planForRange(stream, first, { range, speed: 1, pacing: 'realtime' });
    expect([...new Set(plan.frames)]).toEqual([first + 1, first + 2]);
    expect(exportFileName(stream, { clip: range, fileBase: 'sample' })).toBe('sample-clip-2-3.mp4');
    expect(exportFileName(stream, { fileBase: 'sample' })).toBe('sample.mp4');
  });

  it('keeps combat steps in the clip column without showing the following damage or earlier actions', () => {
    const stream = makeSampleStream();
    const fromIndex = stream.events.findIndex(e => e.kind === 'phase' && e.phase === 'Phase_Combat');
    const toIndex = stream.events.findIndex(e => e.kind === 'block');
    const rows = clipLog(stream, { fromIndex, toIndex });
    expect(rows.map(row => row.seq)).toEqual(stream.events.slice(fromIndex, toIndex + 1).map(event => event.seq));
  });

  it('preserves whole game and from here bounds and flags clips longer than 20 minutes', () => {
    const stream = makeSampleStream();
    const first = openingEndIndex(stream.events);
    const current = first + 4;
    const plan = (range: 'here' | 'game' | { fromIndex: number; toIndex: number }) =>
      planForRange(stream, current, { range, speed: 1, pacing: 'realtime' });
    expect(plan('game').fromIndex).toBe(first);
    expect(plan('here').fromIndex).toBe(current);
    stream.events[current + 1].t += 1200;
    expect(plan({ fromIndex: current, toIndex: current + 1 }).truncated).toBe(true);
  });
});
