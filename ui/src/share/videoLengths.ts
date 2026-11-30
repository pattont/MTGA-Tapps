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

export type VideoLengths = Record<ShareSpeed, number> & {
  /** Speeds whose video the 20-minute cap cuts short (they end before the game does). */
  truncated: ShareSpeed[];
};

export function videoLengths(events: ReplayEvent[], pacing: Pacing): VideoLengths {
  const fromIndex = openingEndIndex(events);
  const plans = SHARE_SPEEDS.map((speed) => [speed, buildVideoPlan(events, { speed, pacing, fromIndex })] as const);
  const seconds = Object.fromEntries(plans.map(([speed, plan]) => [speed, plan.seconds])) as Record<ShareSpeed, number>;
  return { ...seconds, truncated: plans.filter(([, plan]) => plan.truncated).map(([speed]) => speed) };
}

/** The slowest speed whose video fits X's limit, or null when none does. */
export function suggestedSpeed(lengths: Record<ShareSpeed, number>): ShareSpeed | null {
  return SHARE_SPEEDS.find((speed) => lengths[speed] <= X_VIDEO_LIMIT_SECONDS) ?? null;
}
