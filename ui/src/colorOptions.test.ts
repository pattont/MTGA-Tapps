import { describe, expect, it } from 'vitest';
import { countColorOptions, hasColors, searchColorOptions } from './colorOptions';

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

describe('searchColorOptions', () => {
  const options = countColorOptions(['BG', 'BG', 'UR', 'G', 'C']);
  const found = (query: string) => searchColorOptions(options, query).map((option) => option.label);

  it('keeps everything, in order, with nothing typed', () => {
    expect(searchColorOptions(options, '  ')).toBe(options);
  });

  it('matches part of the name, a color\'s name from its start, or the letters', () => {
    expect(found('GOL')).toEqual(['Golgari']);
    expect(found('green')).toEqual(['Golgari', 'Mono-Green']);
    expect(found('bl')).toEqual(['Golgari', 'Izzet']);
    expect(found('bg')).toEqual(['Golgari']);
    expect(found('colorless')).toEqual(['Colorless']);
  });

  it('needs every word typed', () => {
    expect(found('mono green')).toEqual(['Mono-Green']);
    expect(found('black red')).toEqual([]);
  });
});
