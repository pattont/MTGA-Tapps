import { describe, expect, it } from 'vitest';
import { combatStops } from './combat';
import { StreamBuilder } from './fixtures/streamBuilder';

const hit = { source: null, target_obj: null, target_seat: 2, amount: 2, combat: true };
const attack = { seat: 1, objs: ['1'], target_seat: 2, target_obj: null };

describe('combat stops', () => {
  it('skips empty phases, groups attackers and includes extra combats in the same turn', () => {
    const stream = new StreamBuilder()
      .turnStart(1, 1)
      .phaseTo('Phase_Combat')
      .add('attack', { ...attack, objs: [] })
      .add('damage', { ...hit, combat: false })
      .turnStart(2, 2)
      .phaseTo('Phase_Combat', 'Step_DeclareAttack')
      .add('attack', attack)
      .add('attack', { ...attack, objs: ['2'] })
      .add('block', { seat: 2, pairs: [{ attacker: '1', blocker: '4' }] })
      .add('damage', hit)
      .phaseTo('Phase_Combat', 'Step_DeclareAttack')
      .add('attack', attack)
      .phaseTo('Phase_Main2')
      .phaseTo('Phase_Combat')
      .add('attack', attack)
      .build({}, { playerSeat: 1 });
    expect(combatStops(stream)).toEqual([6, 11, 14]);
  });

  it('uses blocks or combat damage in reconstructed games without attack rows', () => {
    const stream = new StreamBuilder()
      .turnStart(1, 1)
      .add('block', { seat: 2, pairs: [{ attacker: '1', blocker: '4' }] })
      .add('damage', hit)
      .turnStart(2, 2)
      .add('damage', hit)
      .add('damage', hit)
      .build({}, { playerSeat: 1, fidelity: 'reconstructed' });
    expect(combatStops(stream)).toEqual([1, 4]);
  });
});
