import { describe, expect, it } from 'vitest';
import { makeSampleStream } from '../fixtures/sampleStream';
import { createInitialState } from '../applyEvent';
import { gameEndScore } from '../gameEnd';
import { buildLogItems } from '../logText';
import type { ReplayStream } from '../types';
import { HIDDEN_OPPONENT, withoutOpponentName } from './anonymize';
import { exportFileName } from './videoPlan';

// An invented opponent, named in their seat, their deck and the action text.
function namedStream(): ReplayStream {
  const stream = makeSampleStream();
  const key = Object.keys(stream.seats).find((seat) => Number(seat) !== stream.player_seat) as string;
  stream.seats[key] = { ...stream.seats[key], name: 'Quillfeather', deck_name: "Quillfeather's Boros", colors: 'WR' };
  const index = stream.events.findIndex((event) => event.log);
  const event = stream.events[index];
  stream.events[index] = {
    ...event,
    log: { text: "Quillfeather's Shock hits You; quillfeather passes", segments: [{ text: "Quillfeather's " }, { card_name: 'Shock' }, { text: ' hits You' }] },
  };
  return stream;
}

describe('the exported video with the opponent name hidden', () => {
  it('draws "Opponent" in the HUD seat, on the ending card and in every caption and log line', () => {
    const original = namedStream();
    const hidden = withoutOpponentName(original);
    const seat = Object.values(hidden.seats).find((s) => s.role === 'opponent');
    expect(seat?.name).toBe(HIDDEN_OPPONENT);
    expect(seat?.deck_name).toBe('Boros');
    // The ending card reads the seat's name.
    expect(gameEndScore(hidden, createInitialState(hidden)).opponentName).toBe('Opponent');
    const text = JSON.stringify(hidden.events.map((e) => e.log)) + JSON.stringify(buildLogItems(hidden));
    expect(text).not.toMatch(/quillfeather/i);
    expect(text).toContain("Opponent's Shock hits You; Opponent passes");
    // The table's own stream is untouched.
    expect(JSON.stringify(original.events.map((e) => e.log))).toContain('Quillfeather');
    expect(gameEndScore(original, createInitialState(original)).opponentName).toBe('Quillfeather');
  });

  it('names the file without the opponent, from the Share dialog’s base when it hands one over', () => {
    const stream = namedStream();
    expect(exportFileName(stream)).toBe('test-deck-vs-quillfeather-s-boros-2026-10-06.mp4');
    expect(exportFileName(stream, { hideOpponentName: true })).toBe('test-deck-vs-boros-2026-10-06.mp4');
    expect(exportFileName(withoutOpponentName(stream), { hideOpponentName: true })).toBe('test-deck-vs-boros-2026-10-06.mp4');
    expect(exportFileName(stream, { fileBase: 'gearwright-artifacts-vs-boros-2026-10-27' })).toBe('gearwright-artifacts-vs-boros-2026-10-27.mp4');
    // Whatever arrives in the address is made safe.
    expect(exportFileName(stream, { fileBase: '../../etc/passwd<script>' })).toBe('etc-passwd-script.mp4');
  });
});
