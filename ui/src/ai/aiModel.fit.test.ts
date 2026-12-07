import { describe, expect, it } from 'vitest';
import type { AiModelPrice, AiPrices } from '../api';
import { fitRows, modelsByCost } from './aiModel';

function price(input: number, output: number, typical?: number): AiModelPrice {
  return {
    input,
    output,
    cached_input: null,
    reasoning: null,
    long_from: null,
    long_input: null,
    long_output: null,
    source: 'models.dev',
    looked_up: '2026-12-01T00:00:00Z',
    typical_usd: typical,
  };
}

function prices(models: Record<string, AiModelPrice>): AiPrices {
  return { looked_up: null, source: null, error: null, running: false, models: { openai: models } } as AiPrices;
}

describe('modelsByCost', () => {
  const list = prices({
    big: price(8, 40, 0.08),
    small: price(0.1, 0.5, 0.001),
    mid: price(2, 10, 0.02),
    'mid-b': price(2, 10, 0.02),
    listed: price(1, 4),
  });

  it('puts the model in use first, then the cheapest typical review up', () => {
    expect(modelsByCost(['big', 'mid-b', 'mid', 'small'], list, 'openai', 'big')).toEqual(['big', 'small', 'mid-b', 'mid']);
    expect(modelsByCost(['big', 'mid', 'small'], list, 'openai', 'small')).toEqual(['small', 'mid', 'big']);
  });

  it('prices a model without a typical review from its list prices', () => {
    // 3,000 tokens in and 800 out at $1 / $4 per million is under mid's 2 cents.
    expect(modelsByCost(['mid', 'listed', 'small'], list, 'openai', '')).toEqual(['small', 'listed', 'mid']);
  });

  it('keeps models without a price last, in the order given, each id once', () => {
    expect(modelsByCost(['new-b', 'big', 'new-a', 'small', 'big', ''], list, 'openai', 'small')).toEqual([
      'small',
      'big',
      'new-b',
      'new-a',
    ]);
    expect(modelsByCost(['b', 'a'], null, 'openai', 'a')).toEqual(['a', 'b']);
  });
});

describe('fitRows', () => {
  const base = { stretch: 0, rest: 0, min: 6, max: 43 };

  it('adds whole rows while there is room, and spreads what is left over the rows', () => {
    // 6 rows of 36 px with 260 px to grow: 13 rows (468), 8 px left, under a pixel a row.
    expect(fitRows({ ...base, bodyHeight: 216, rows: 6, room: 260 })).toEqual({ rows: 13, stretch: 0, rest: 8 });
    // 30 px left over 13 rows: 2 px each, 4 px after the table.
    expect(fitRows({ ...base, bodyHeight: 216, rows: 6, room: 282 })).toEqual({ rows: 13, stretch: 2, rest: 4 });
  });

  it('gives the same answer again once it is applied', () => {
    const first = fitRows({ ...base, bodyHeight: 216, rows: 6, room: 282 });
    const drawn = first.rows * (36 + first.stretch);
    expect(fitRows({ ...base, bodyHeight: drawn, rows: first.rows, stretch: first.stretch, rest: first.rest, room: 0 })).toEqual(first);
  });

  it('takes rows away when the neighbour is shorter, down to the fewest', () => {
    expect(fitRows({ ...base, bodyHeight: 468, rows: 13, room: -100 })).toEqual({ rows: 10, stretch: 0, rest: 8 });
    expect(fitRows({ ...base, bodyHeight: 468, rows: 13, room: -400 })).toEqual({ rows: 6, stretch: 0, rest: 0 });
  });

  it('adds nothing when every model is drawn and far more room is left', () => {
    expect(fitRows({ ...base, max: 4, bodyHeight: 144, rows: 4, room: 300 })).toEqual({ rows: 4, stretch: 0, rest: 0 });
  });

  it('answers the fewest rows when nothing was measured', () => {
    expect(fitRows({ ...base, bodyHeight: 0, rows: 6, room: 0 })).toEqual({ rows: 6, stretch: 0, rest: 0 });
    expect(fitRows({ ...base, max: 2, bodyHeight: 0, rows: 0, room: 0 })).toEqual({ rows: 2, stretch: 0, rest: 0 });
  });
});
