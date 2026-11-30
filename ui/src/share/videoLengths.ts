/**
 * How long the exported video of a game runs at 1×, 2× and 4×, worked out
 * with the export's own plan and its defaults (the whole game from turn 1,
 * the viewer's pacing), so the numbers match what Export video produces.
 */
import { buildVideoPlan } from '../replay/export/videoPlan';
import type { Pacing, PlaybackSpeed } from '../replay/player';
import { openingEndIndex } from '../replay/scrub';
import type { ReplayEvent } from '../replay/types';
import { X_VIDEO_LIMIT_SECONDS } from './xPost';

export const SHARE_SPEEDS = [1, 2, 4] as const satisfies readonly PlaybackSpeed[];
export type ShareSpeed = (typeof SHARE_SPEEDS)[number];

export type VideoLengths = Record<ShareSpeed, number>;

export function videoLengths(events: ReplayEvent[], pacing: Pacing): VideoLengths {
  const fromIndex = openingEndIndex(events);
  const at = (speed: ShareSpeed) => buildVideoPlan(events, { speed, pacing, fromIndex }).seconds;
  return { 1: at(1), 2: at(2), 4: at(4) };
}

/** The slowest speed whose video fits X's limit, or null when none does. */
export function suggestedSpeed(lengths: VideoLengths): ShareSpeed | null {
  return SHARE_SPEEDS.find((speed) => lengths[speed] <= X_VIDEO_LIMIT_SECONDS) ?? null;
}
