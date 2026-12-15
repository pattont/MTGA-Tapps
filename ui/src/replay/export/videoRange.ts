import { buildLogItems } from '../logText';
import type { Pacing, PlaybackSpeed } from '../player';
import { actionRows, stepRow } from '../replayActions';
import { openingEndIndex } from '../scrub';
import type { ReplayStream } from '../types';
import { buildVideoPlan, type VideoPlan } from './videoPlan';

export interface Clip {
  fromIndex: number;
  toIndex: number;
}

export type VideoRange = 'game' | 'here' | Clip;

/** One source of bounds for the estimate and the renderer. Clip ends are inclusive. */
export function planForRange(
  stream: ReplayStream,
  current: number,
  { range, speed, pacing }: { range: VideoRange; speed: PlaybackSpeed; pacing: Pacing },
): VideoPlan {
  const first = openingEndIndex(stream.events);
  const bounds = typeof range === 'object' ? range : { fromIndex: range === 'here' ? current : first, toIndex: stream.events.length - 1 };
  return buildVideoPlan(stream.events, { ...bounds, fromIndex: Math.max(first, bounds.fromIndex), showFirstFrame: typeof range === 'object', speed, pacing });
}

/** The column draws rows ahead of the current action too. Never show what happens after a clip. */
export function clipLog(stream: ReplayStream, clip: Clip) {
  const rows = actionRows(stream, buildLogItems(stream), clip.fromIndex, clip.toIndex);
  // Even a one-event clip of a silent step should have a caption in its column.
  return rows.length ? rows : [stepRow(stream.events[clip.fromIndex], stream)];
}
