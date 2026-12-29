import { describe, expect, it } from 'vitest';
import { card, StreamBuilder } from '../fixtures/streamBuilder';
import { tableGeometry } from '../layout';
import { DEFAULT_PREFS } from '../prefs';
import { buildTimeline } from '../reducer';
import { exportFaces } from './exportArt';
import { buildVideoPlan } from './videoPlan';

describe('exportFaces', () => {
  it('includes the starting board and spell but skips cards that appear only outside the clip', () => {
    const stream = new StreamBuilder()
      .turnStart(1, 1)
      .move('1', 'land', 'hand', 'battlefield', 1, 'play_land')
      .move('2', 'spell', 'library', 'hand', 1, 'draw')
      .cast('2', 'spell', 1, 'cast')
      .phaseTo('Phase_Main1')
      .move('3', 'later', 'library', 'hand', 1, 'draw')
      .build({ land: card('Island', 'Land'), spell: card('Opt', 'Instant'), later: card('Elf', 'Creature') }, { playerSeat: 1 });
    const timeline = buildTimeline(stream);
    const memo = timeline.memo;
    const plan = buildVideoPlan(stream.events, { speed: 1, pacing: 'paced', fromIndex: 5, toIndex: 5 });
    expect(exportFaces(timeline, plan, DEFAULT_PREFS, tableGeometry())).toEqual(new Set(['land', 'spell']));
    expect(timeline.memo).toBe(memo);
  });
});
