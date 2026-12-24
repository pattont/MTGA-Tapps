import type { AiReviewMoment } from '../api';
import type { ScrubSegment } from './scrub';

export interface CoachMarker {
  turn: number;
  seq: number;
  left: number;
  moments: AiReviewMoment[];
}

export const MARKER_WIDTH = 44;

/** One button per reviewed turn. Keep all the buttons reachable even on a very long timeline. */
export function coachMarkers(
  segments: ScrubSegment[],
  moments: AiReviewMoment[],
  width: number,
  events?: readonly { seq: number; row_id?: number | null }[],
): CoachMarker[] {
  const markers: CoachMarker[] = [];
  for (const segment of segments) {
    if (segment.turn === null) continue;
    const group = moments.filter((moment) => moment.turn === segment.turn);
    if (!group.length) continue;
    const end = segments.find((s) => s.firstSeq > segment.firstSeq)?.firstSeq ?? Infinity;
    const event = events?.find(
      (e) => e.seq >= segment.firstSeq && e.seq < end && e.row_id != null && group.some((m) => m.row_id === e.row_id),
    );
    markers.push({
      turn: segment.turn,
      seq: event?.seq ?? segment.firstSeq,
      left: segment.start * width,
      moments: group,
    });
  }
  let nextLeft = 0;
  markers.forEach((marker, i) => {
    const lastLeft = width - (markers.length - i) * MARKER_WIDTH;
    marker.left = Math.max(nextLeft, Math.min(marker.left, lastLeft));
    nextLeft = marker.left + MARKER_WIDTH;
  });
  return markers;
}
