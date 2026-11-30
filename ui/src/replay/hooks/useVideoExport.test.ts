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

  it('hands the scene a stream without the opponent name only when asked', () => {
    const stream = makeSampleStream();
    const key = Object.keys(stream.seats).find((seat) => Number(seat) !== stream.player_seat) as string;
    stream.seats[key] = { ...stream.seats[key], name: 'Quillfeather' };
    const clock = new PlaybackClock(buildTimeline(stream));
    const { result } = renderHook(() => useVideoExport(stream, clock, 0));
    act(() => result.current.start(options(true)));
    expect(result.current.handle?.stream.seats[key].name).toBe('Opponent');
    expect(result.current.handle?.job.hideOpponentName).toBe(true);
    act(() => result.current.close());
    act(() => result.current.start(options(false)));
    expect(result.current.handle?.stream.seats[key].name).toBe('Quillfeather');
    clock.dispose();
  });
});
