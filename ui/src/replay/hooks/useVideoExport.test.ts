import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeSampleStream } from '../fixtures/sampleStream';
import { PlaybackClock } from '../player';
import { buildTimeline } from '../reducer';
import { useVideoExport, type ExportOptions } from './useVideoExport';

const options = (hide: boolean): ExportOptions => ({
  speed: 4,
  pacing: 'paced',
  range: 'game',
  targetWidth: 1280,
  includeLog: true,
  quality: 'balanced',
  format: 'h264',
  hideOpponentName: hide,
  fileBase: null,
});

describe('useVideoExport', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('retries an incompatible variable-rate stream once with a fresh clock and the original clip', () => {
    const timeline = buildTimeline(makeSampleStream());
    const clock = new PlaybackClock(timeline);
    const { result } = renderHook(() => useVideoExport(timeline, clock));
    const range = { fromIndex: clock.snapshot.index + 1, toIndex: clock.snapshot.index + 5 };
    act(() => result.current.start({ ...options(true), variable: true, range }));
    const original = result.current.handle!;
    original.clock.step(1);
    act(() => original.onTimingFallback());
    const retry = result.current.handle!;
    expect(retry.job).toMatchObject({ variable: false, retried: true, hideOpponentName: true, clip: range });
    expect(retry.job.plan).toBe(original.job.plan);
    expect(retry.clock.snapshot.index).toBe(range.fromIndex);
    act(() => {
      original.onError('stale');
      original.onTimingFallback();
      retry.onTimingFallback();
    });
    expect(result.current.handle).toBe(retry);
    act(() => result.current.cancel());
    act(() => original.onTimingFallback());
    expect(result.current.state.status).toBe('idle');
  });

  it('keeps the viewing clock separate, restores play state and ignores late callbacks after cancellation', () => {
    const stream = makeSampleStream();
    const timeline = buildTimeline(stream);
    const clock = new PlaybackClock(timeline);
    const { result } = renderHook(() => useVideoExport(timeline, clock));
    const start = clock.snapshot.index;
    const range = { fromIndex: start + 4, toIndex: start + 7 };
    clock.play();
    act(() => result.current.start({ ...options(false), range }));
    const first = result.current.handle!;
    expect(first.clock.snapshot.index).toBe(range.fromIndex);
    expect(clock.isPlaying).toBe(false);
    first.clock.step(1);
    expect(clock.snapshot.index).toBe(start);
    act(() => result.current.cancel());
    expect(clock.isPlaying).toBe(true);
    clock.pause();
    act(() => result.current.start(options(false)));
    const second = result.current.handle!;
    act(() => first.onError('late failure'));
    expect(result.current.handle).toBe(second);
    act(() => second.onError('encoding failed'));
    expect(result.current.state).toEqual({ status: 'error', message: 'encoding failed' });
    expect(clock.isPlaying).toBe(false);
    expect(clock.snapshot.index).toBe(start);
    clock.dispose();
  });

  it('hands the scene a stream without the opponent name only when asked', () => {
    const stream = makeSampleStream();
    const key = Object.keys(stream.seats).find((seat) => Number(seat) !== stream.player_seat) as string;
    stream.seats[key] = { ...stream.seats[key], name: 'Quillfeather' };
    const timeline = buildTimeline(stream);
    const clock = new PlaybackClock(timeline);
    const { result } = renderHook(() => useVideoExport(timeline, clock));
    act(() => result.current.start(options(true)));
    expect(result.current.handle?.stream.seats[key].name).toBe('Opponent');
    expect(result.current.handle?.job.hideOpponentName).toBe(true);
    act(() => result.current.close());
    act(() => result.current.start(options(false)));
    expect(result.current.handle?.stream.seats[key].name).toBe('Quillfeather');
    clock.dispose();
  });
});
