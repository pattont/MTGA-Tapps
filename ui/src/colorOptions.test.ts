import { describe, expect, it } from 'vitest';
import { countColorOptions, hasColors } from './colorOptions';

describe('countColorOptions', () => {
  it('counts each combination once per row, whatever order its letters come in, most first', () => {
    expect(countColorOptions(['BG', 'GB', 'R', '', null, undefined, 'UR', 'UR', 'RU'])).toEqual([
      { value: 'UR', label: 'Izzet', games: 3 },
      { value: 'BG', label: 'Golgari', games: 2 },
      { value: 'R', label: 'Mono-Red', games: 1 },
    ]);
  });

  it('orders a tie by name and is empty with nothing colored', () => {
    expect(countColorOptions(['W', 'G']).map((option) => option.label)).toEqual(['Mono-Green', 'Mono-White']);
    expect(countColorOptions(['', null])).toEqual([]);
  });
});

describe('hasColors', () => {
  it('matches the exact combination, and everything when nothing is picked', () => {
    expect(hasColors('GB', 'BG')).toBe(true);
    expect(hasColors('BGR', 'BG')).toBe(false);
    expect(hasColors('', 'BG')).toBe(false);
    expect(hasColors(null, '')).toBe(true);
  });
});
