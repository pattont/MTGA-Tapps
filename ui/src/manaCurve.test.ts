import { describe, expect, it } from 'vitest';
import {
  bucketSummary,
  cardManaCostOf,
  colorSymbols,
  curveAxis,
  curveLine,
  manaCurve,
  unknownText,
  type CurveCard,
  type CurveCost,
} from './manaCurve';

const card = (quantity: number, display_name: string, type_category: string, deck_zone = 'deck'): CurveCard => ({
  display_name,
  quantity,
  type_category,
  deck_zone,
});

const COSTS: Record<string, CurveCost> = {
  'Moss Sprite': { mana_cost: '{G}', mana_value: 1 },
  'Quick Hex': { mana_cost: '{B}', mana_value: 1 },
  'Bog Hound': { mana_cost: '{1}{B}', mana_value: 2 },
  'Grove Pact': { mana_cost: '{1}{G/W}', mana_value: 2 },
  'Ember Surge': { mana_cost: '{X}{R}{R}', mana_value: 2 },
  'Twinbloom Seer // Twinbloom Rite': { mana_cost: '{2}{G} // {3}{U}{U}', mana_value: 3 },
  'Old Colossus': { mana_cost: '{9}', mana_value: 9 },
  'Hollow Idol': { mana_cost: '{C}{C}', mana_value: 2 },
  'Glade Warden': { mana_cost: '{3}{G}{G}', mana_value: 5 },
  'Free Whisper': { mana_cost: '', mana_value: 0 },
};
const costOf = (name: string) => COSTS[name] ?? null;

describe('manaCurve', () => {
  it('counts nonland copies by mana value, creatures apart, lands and the sideboard out', () => {
    const curve = manaCurve(
      [
        card(4, 'Moss Sprite', 'Creature'),
        card(3, 'Quick Hex', 'Instant'),
        card(4, 'Bog Hound', 'Creature'),
        card(2, 'Grove Pact', 'Sorcery'),
        card(1, 'Old Colossus', 'Artifact, Creature'),
        card(1, 'Free Whisper', 'Sorcery'),
        card(10, 'Forest', 'Land'),
        card(9, 'Swamp', 'Land'),
        card(3, 'Glade Warden', 'Creature', 'sideboard'),
      ],
      costOf,
    );
    expect(curve.buckets.map((bucket) => bucket.label)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7+']);
    expect(curve.buckets.map((bucket) => bucket.count)).toEqual([1, 7, 6, 0, 0, 0, 0, 1]);
    expect(curve.buckets[1]).toMatchObject({ creatures: 4, other: 3 });
    expect(curve.buckets[1].cards.map((line) => line.text)).toEqual(['4 Moss Sprite', '3 Quick Hex']);
    // Mana value 9 sits on 7+, and a card typed "Artifact, Creature" is a creature.
    expect(curve.buckets[7]).toMatchObject({ count: 1, creatures: 1, other: 0 });
    expect(curve).toMatchObject({ nonland: 15, creatures: 9, other: 6, lands: 19, total: 34, unknown: 0, max: 7 });
    // (4 + 3 + 8 + 4 + 9 + 0) / 15
    expect(curve.average).toBe(1.87);
  });

  it('puts the commander on the curve and reads a two-faced card by its front face', () => {
    const curve = manaCurve(
      [card(1, 'Twinbloom Seer // Twinbloom Rite', 'Creature', 'commander'), card(2, 'Moss Sprite', 'Creature')],
      costOf,
    );
    expect(curve.buckets[3].cards).toEqual([
      { name: 'Twinbloom Seer // Twinbloom Rite', face: 'Twinbloom Seer', quantity: 1, creature: true, cost: '{2}{G}', text: '1 Twinbloom Seer' },
    ]);
    expect(curve.total).toBe(3);
    // Only the front face's {G} counts: no blue.
    expect(curve.colors).toEqual([{ color: 'G', name: 'Green', symbols: 3, share: 100 }]);
  });

  it('counts a hybrid symbol once for each of its colors; generic, X and colorless ask for none', () => {
    expect(colorSymbols('{1}{G/W}{G/W}')).toEqual({ W: 2, U: 0, B: 0, R: 0, G: 2 });
    expect(colorSymbols('{X}{R}{R}')).toEqual({ W: 0, U: 0, B: 0, R: 2, G: 0 });
    expect(colorSymbols('{C}{C}{S}{2}')).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0 });
    expect(colorSymbols('{2/U}{B/P}')).toEqual({ W: 0, U: 1, B: 1, R: 0, G: 0 });
    expect(colorSymbols(null)).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0 });
  });

  it('gives whole shares that add up to 100, most asked for first', () => {
    const curve = manaCurve(
      [card(1, 'Moss Sprite', 'Creature'), card(1, 'Quick Hex', 'Instant'), card(1, 'Ember Surge', 'Sorcery'), card(1, 'Hollow Idol', 'Artifact')],
      costOf,
    );
    // G 1, B 1, R 2: 25 / 25 / 50.
    expect(curve.colors.map((entry) => [entry.color, entry.symbols, entry.share])).toEqual([
      ['R', 2, 50],
      ['B', 1, 25],
      ['G', 1, 25],
    ]);
    const thirds = manaCurve([card(1, 'Moss Sprite', 'Creature'), card(1, 'Quick Hex', 'Instant'), card(1, 'Grove Pact', 'Sorcery')], costOf);
    // G 2, B 1, W 1: 50 / 25 / 25.
    expect(thirds.colors.reduce((sum, entry) => sum + entry.share, 0)).toBe(100);
    const odd = manaCurve([card(1, 'Moss Sprite', 'Creature'), card(1, 'Quick Hex', 'Instant'), card(1, 'Ember Surge', 'Sorcery'), card(1, 'Glade Warden', 'Creature')], costOf);
    // G 3, R 2, B 1: 50 / 33 / 17.
    expect(odd.colors.map((entry) => entry.share)).toEqual([50, 33, 17]);
    expect(odd.symbols).toBe(6);
  });

  it('leaves cards with no known cost out of the curve, the average and the colors, and says so', () => {
    const curve = manaCurve([card(2, 'Moss Sprite', 'Creature'), card(3, 'Mystery Card', 'Instant'), card(5, 'Forest', 'Land')], costOf);
    expect(curve).toMatchObject({ nonland: 2, unknown: 3, total: 10, lands: 5, average: 1 });
    expect(unknownText(curve)).toBe('3 cards with no known cost are left out');
    expect(unknownText(manaCurve([card(1, 'Mystery Card', 'Instant')], costOf))).toBe('1 card with no known cost is left out');
  });

  it('answers an empty deck with nothing on the curve', () => {
    const curve = manaCurve([], costOf);
    expect(curve).toMatchObject({ nonland: 0, total: 0, lands: 0, average: null, max: 0, colors: [], symbols: 0 });
    expect(curve.buckets).toHaveLength(8);
    expect(curveLine(curve)).toBeNull();
  });

  it('words a column for the text alternative and the game report line', () => {
    const curve = manaCurve(
      [card(4, 'Moss Sprite', 'Creature'), card(3, 'Quick Hex', 'Instant'), card(4, 'Bog Hound', 'Creature'), card(1, 'Old Colossus', 'Creature'), card(12, 'Forest', 'Land')],
      costOf,
    );
    expect(bucketSummary(curve.buckets[1])).toBe('1 mana: 7 cards (4 creatures, 3 other)');
    expect(bucketSummary(curve.buckets[0])).toBe('0 mana: no cards');
    expect(bucketSummary(curve.buckets[7])).toBe('7 or more mana: 1 card (1 creature, 0 other)');
    expect(curveLine(curve)).toBe('Curve: 1 ×7 · 2 ×4 · 7+ ×1 · average 2.00 · 12 lands of 24');
  });

  it('reads a payload’s card_mana map by name, any case, or front face', () => {
    const lookup = cardManaCostOf({
      'Moss Sprite': { mana_cost: '{G}', mana_value: 1 },
      'Twinbloom Seer // Twinbloom Rite': { mana_cost: '{2}{G}', mana_value: 3 },
    });
    expect(lookup('Moss Sprite')).toEqual({ mana_cost: '{G}', mana_value: 1 });
    expect(lookup('moss sprite')).toEqual({ mana_cost: '{G}', mana_value: 1 });
    expect(lookup('Twinbloom Seer')).toEqual({ mana_cost: '{2}{G}', mana_value: 3 });
    expect(lookup('Nothing Here')).toBeNull();
    expect(cardManaCostOf(undefined)('Moss Sprite')).toBeNull();
  });
});

describe('curveAxis', () => {
  it('gives whole-number ticks from 0 to the first tick at or above the tallest bucket', () => {
    expect(curveAxis(11)).toEqual({ top: 12, ticks: [0, 4, 8, 12] });
    expect(curveAxis(3)).toEqual({ top: 3, ticks: [0, 1, 2, 3] });
    expect(curveAxis(5)).toEqual({ top: 5, ticks: [0, 1, 2, 3, 4, 5] });
    expect(curveAxis(7)).toEqual({ top: 8, ticks: [0, 2, 4, 6, 8] });
    expect(curveAxis(22)).toEqual({ top: 25, ticks: [0, 5, 10, 15, 20, 25] });
    expect(curveAxis(38)).toEqual({ top: 40, ticks: [0, 10, 20, 30, 40] });
  });

  it('never needs more than five steps, and the tallest bucket always fits', () => {
    for (let max = 0; max <= 400; max += 1) {
      const axis = curveAxis(max);
      expect(axis.ticks.length).toBeLessThanOrEqual(6);
      expect(axis.top).toBeGreaterThanOrEqual(max);
      expect(axis.ticks[0]).toBe(0);
      expect(axis.ticks[axis.ticks.length - 1]).toBe(axis.top);
    }
  });

  it('keeps a frame for an empty curve', () => {
    expect(curveAxis(0)).toEqual({ top: 1, ticks: [0, 1] });
  });
});
