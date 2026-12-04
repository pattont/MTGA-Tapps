import { describe, expect, it } from 'vitest';
import { handSizeText, handTypeCounts, primaryType, typeCountText } from './openingHand';

const hand = (...types: (string | null)[]) => types.map((type_category) => ({ type_category }));

describe('the kept hand summary', () => {
  it('counts lands first, then the type with the most cards', () => {
    expect(handTypeCounts(hand('Creature', 'Land', 'Instant', 'Land', 'Instant', 'Land', 'Creature'))).toEqual([
      { type: 'Land', count: 3 },
      { type: 'Creature', count: 2 },
      { type: 'Instant', count: 2 },
    ]);
  });

  it('puts the more numerous type ahead and Other last', () => {
    expect(handTypeCounts(hand(null, 'Sorcery', 'Creature', 'Sorcery', ''))).toEqual([
      { type: 'Sorcery', count: 2 },
      { type: 'Creature', count: 1 },
      { type: 'Other', count: 2 },
    ]);
  });

  it('reads a compound type by its first type', () => {
    expect(primaryType('Creature, Artifact')).toBe('Creature');
    expect(handTypeCounts(hand('Creature, Artifact', 'Creature'))).toEqual([{ type: 'Creature', count: 2 }]);
  });

  it('is empty for no cards', () => {
    expect(handTypeCounts([])).toEqual([]);
  });

  it('words the counts', () => {
    expect(typeCountText({ type: 'Land', count: 3 })).toBe('3 Lands');
    expect(typeCountText({ type: 'Creature', count: 1 })).toBe('1 Creature');
    expect(typeCountText({ type: 'Sorcery', count: 2 })).toBe('2 Sorceries');
    expect(typeCountText({ type: 'Other', count: 2 })).toBe('2 Other');
    expect(handSizeText(7)).toBe('7 cards');
    expect(handSizeText(1)).toBe('1 card');
  });
});
