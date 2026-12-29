import { describe, expect, it } from 'vitest';
import { makeSampleStream } from '../fixtures/sampleStream';
import { frameDuration, FrameTiming, VariableTimingError } from './frameTiming';
import { buildVideoPlan } from './videoPlan';

describe('variable frame timing', () => {
  it('reproduces the entire event sequence, including simultaneous events, seeks and the last two frames', () => {
    const stream = makeSampleStream();
    for (const pacing of ['paced', 'realtime'] as const) {
      for (const speed of [1, 8] as const) {
        const { frames } = buildVideoPlan(stream.events, { pacing, speed });
        const samples: number[] = [];
        const expanded: number[] = [];
        for (let i = 0; i < frames.length;) {
          samples.push(i);
          const duration = frameDuration(frames, i, 60);
          expanded.push(...Array(duration).fill(frames[i]));
          i += duration;
        }
        expect(expanded).toEqual([...frames]);
        expect(samples.slice(-2)).toEqual([frames.length - 2, frames.length - 1]);
        for (let i = 0; i < frames.length; i += 60) expect(samples).toContain(i);
      }
    }
    expect(frameDuration(Int32Array.of(1), 0, 60)).toBe(1);
  });

  it('allows fixed offsets but rejects reordered, dropped, extra or retimed frames', () => {
    function submit() {
      const timing = new FrameTiming();
      timing.submit(0, 33_333);
      timing.submit(33_333, 500_000);
      timing.submit(533_333, 33_333);
      timing.receive(33_333);
      return timing;
    }
    const timing = submit();
    expect(timing.receive(66_666)).toEqual({ timestamp: 33_333, duration: 500_000 });
    timing.receive(566_666);
    timing.verify();
    expect(() => timing.receive(600_000)).toThrow(VariableTimingError);
    expect(() => submit().receive(566_666)).toThrow(VariableTimingError);
    expect(() => submit().verify()).toThrow(VariableTimingError);
    const retimed = submit();
    retimed.receive(66_666);
    expect(() => retimed.receive(99_999)).toThrow(VariableTimingError);
  });
});
