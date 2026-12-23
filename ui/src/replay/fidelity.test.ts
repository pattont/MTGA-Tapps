import { expect, it } from 'vitest';
import { applyEvent, createInitialState } from './applyEvent';
import { card, StreamBuilder } from './fixtures/streamBuilder';
import { rowOf } from './layout';
import { actionText } from './replayActions';

it('keeps a temporary copy in one slot and restores land stats and abilities', () => {
  const b = new StreamBuilder();
  const cards = { land: card('Mirror', 'Land'), copy: card('Giant', 'Creature') };
  b.turnStart(3, 2).move('7', 'land', 'limbo', 'battlefield', 2, 'play_land');
  b.add('abilities', { obj: '7', card: 'land', previous: [], abilities: [],
    gained: ['tap: Add CC.'], mana_options: ['tap: Add CC.'] });
  b.add('tap', { objs: ['7'], payments: [{ obj: '7', card: 'land', symbols: ['C', 'C'] }] });
  b.add('abilities', { obj: '7', card: 'land', previous: [], abilities: [], lost: ['tap: Add CC.'] });
  b.add('untap', { objs: ['7'] });
  b.add('identity', { obj: '7', card: 'copy', base_card: 'land', face_down: false,
    types: ['Creature'], power: 12, toughness: 12 });
  b.add('identity', { obj: '7', card: 'land', face_down: false, types: ['Land'] });
  b.add('identity', { obj: '7', card: 'land', face_down: false, types: ['Land', 'Creature'], power: 0, toughness: 4 });
  b.move('7', 'land', 'battlefield', 'hand', 2, 'bounce');
  const stream = b.build(cards, { playerSeat: 2 });
  let state = createInitialState(stream);
  const frames = stream.events.map(event => {
    state = applyEvent(state, event);
    return state;
  });
  const at = (i: number) => frames[i].objects.get('7')!;
  expect(at(2).manaOptions).toEqual(['tap: Add CC.']);
  expect(actionText(stream.events[3], stream)).toBe('Mirror · Paid {C}{C}');
  expect(at(4).manaOptions).toBeUndefined();
  expect(at(6)).toMatchObject({ card: 'copy', baseCard: 'land', power: 12, toughness: 12, tapped: false });
  expect(rowOf(at(6), cards)).toBe('creatures');
  expect(frames[6].seats[2].zones.battlefield).toEqual(['7']);
  expect(at(7)).toMatchObject({ card: 'land', power: null, toughness: null });
  expect(rowOf(at(7), cards)).toBe('lands');
  expect(rowOf(at(8), cards)).toBe('creatures');
  expect(at(9).currentTypes).toBeUndefined();
  expect(frames[9].seats[2].zones.battlefield).toEqual([]);
  expect(frames[9].seats[2].zones.hand).toEqual(['7']);
});
