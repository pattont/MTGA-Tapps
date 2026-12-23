import { expect, it } from 'vitest';
import { MARKER_WIDTH, coachMarkers } from './coachMarkers';
import type { AiReviewMoment } from '../api';

it('keeps closely spaced Coach markers distinct at the end of the timeline and targets the original turns', () => {
  const segments = [30, 31, 32].map((turn, i) => ({
    key: String(turn),
    turn,
    start: 0.97 + 0.01 * i,
    end: 0.98 + 0.01 * i,
    seat: 1,
    firstSeq: 100 + i,
  }));
  const moments = [31, 30, 31, 32, 35].map((turn): AiReviewMoment => ({
    turn,
    title: 'Test',
    card: null,
    assessment: 'good',
    what_happened: '',
    advice: null,
  }));
  const markers = coachMarkers(segments, moments, 800);
  expect(markers.map((marker) => marker.seq)).toEqual([100, 101, 102]);
  expect(markers[1].moments).toHaveLength(2);
  expect(markers[2].left + MARKER_WIDTH).toBeLessThanOrEqual(800);
  expect(markers[1].left - markers[0].left).toBeGreaterThanOrEqual(MARKER_WIDTH);
  expect(markers[2].left - markers[1].left).toBeGreaterThanOrEqual(MARKER_WIDTH);
});

it('jumps to the cited row only inside the reviewed turn', () => {
  const segments = [1, 2].map((turn, i) => ({
    key: String(turn),
    turn,
    start: i / 2,
    end: (i + 1) / 2,
    seat: 1,
    firstSeq: 10 * i,
  }));
  const moment: AiReviewMoment = {
    turn: 1,
    row_id: 42,
    title: 'Block',
    assessment: 'good',
    card: null,
    what_happened: '',
    advice: null,
  };
  expect(coachMarkers(segments, [moment], 500, [{ seq: 6, row_id: 42 }])[0].seq).toBe(6);
  expect(coachMarkers(segments, [moment], 500, [{ seq: 12, row_id: 42 }])[0].seq).toBe(0);
});
