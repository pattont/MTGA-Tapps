import { describe, expect, it } from 'vitest';
import { costAmount, formatCost, formatPerMillion, kindLabel, usageKinds, usageSummary, usageTotal } from './aiCost';
import { monthTitle, priceOf, shiftMonth, thisMonth } from './aiModel';

describe('formatCost', () => {
  it('says every figure as "about", in cents under a dollar', () => {
    expect(formatCost(0.0011)).toBe('about 0.1¢');
    expect(formatCost(0.0007)).toBe('under 0.1¢');
    expect(formatCost(0.004)).toBe('about 0.4¢');
    expect(formatCost(0.021)).toBe('about 2¢');
    expect(formatCost(0.5)).toBe('about 50¢');
    expect(formatCost(1.234)).toBe('about $1.23');
  });

  it('adds a reasoning model\'s ceiling, a local model\'s "free" and Google\'s free tier', () => {
    expect(formatCost(0.0011, { atMost: 0.0041 })).toBe('about 0.1¢, at most 0.5¢');
    expect(formatCost(0.021, { atMost: 0.031 })).toBe('about 2¢, at most 4¢');
    expect(formatCost(0.021, { atMost: 0.07 })).toBe('about 2¢, at most 7¢');
    expect(formatCost(0.0007, { atMost: 0.0009 })).toBe('under 0.1¢, at most 0.1¢');
    expect(formatCost(0.003, { atMost: null })).toBe('about 0.3¢');
    expect(formatCost(0, { local: true })).toBe('Local provider · no hosted fee tracked');
    expect(formatCost(0.004, { freeTier: true })).toBe('about 0.4¢ (free if your Google key has no billing)');
  });

  it('writes amounts and per-million prices plainly', () => {
    expect(costAmount(0.02)).toBe('2¢');
    expect(formatPerMillion(0.1)).toBe('$0.10');
    expect(formatPerMillion(2.5)).toBe('$2.50');
    expect(formatPerMillion(0.075)).toBe('$0.075');
    expect(formatPerMillion(0)).toBe('$0');
  });
});

describe('the month total', () => {
  const month = { requests: 38, by_kind: { deck_name: 31, game: 5, losses: 2 }, cost_usd: 0.021, unpriced: 0, local: 0 };

  it('names what the requests were', () => {
    expect(usageTotal(month)).toBe('about 2¢');
    expect(usageKinds(month)).toBe('31 deck names, 7 AI Coach answers');
    expect(usageSummary(month)).toBe('38 requests: 31 deck names, 7 AI Coach answers');
    expect(usageSummary({ ...month, requests: 1, by_kind: { deck_name: 1 } })).toBe('1 request: 1 deck name');
  });

  it('says when nothing was asked, nothing was priced, or everything ran locally', () => {
    expect(usageTotal({ requests: 0, by_kind: {}, cost_usd: null })).toBe('Nothing yet');
    expect(usageSummary({ requests: 0, by_kind: {}, cost_usd: null })).toBe('No AI requests this month.');
    expect(usageTotal({ requests: 3, by_kind: { deck_name: 3 }, cost_usd: null, local: 3 })).toBe('Free');
    expect(usageTotal({ requests: 3, by_kind: { deck_name: 3 }, cost_usd: null, unpriced: 3 })).toBe('No price found');
    expect(usageSummary({ requests: 3, by_kind: { deck_name: 3 }, cost_usd: null, unpriced: 2, local: 1 })).toBe(
      '3 requests: 3 deck names (1 local request, 2 without a price)',
    );
  });

  it('labels each kind of request', () => {
    expect(kindLabel('deck_name')).toBe('Deck name');
    expect(kindLabel('game')).toBe('Game review');
    expect(kindLabel('something')).toBe('something');
  });
});

describe('aiModel', () => {
  it('finds a dated model under its undated price, as the tracker does', () => {
    const prices = {
      looked_up: null,
      source: null,
      error: null,
      running: false,
      models: {
        openai: {
          'gpt-6-luna': {
            input: 0.1,
            output: 0.5,
            cached_input: null,
            reasoning: true,
            long_from: null,
            long_input: null,
            long_output: null,
            source: 'models.dev',
            looked_up: '2026-12-01T12:00:00+00:00',
          },
        },
      },
    };
    expect(priceOf(prices, 'openai', 'gpt-6-luna-2026-11-03')?.input).toBe(0.1);
    expect(priceOf(prices, 'openai', 'gpt-6-luna-20261103')?.input).toBe(0.1);
    expect(priceOf(prices, 'openai', 'gpt-unknown')).toBeNull();
    expect(priceOf(null, 'openai', 'gpt-6-luna')).toBeNull();
  });

  it('steps through calendar months', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(thisMonth(new Date(2026, 10, 30))).toBe('2026-11');
    expect(monthTitle('2026-11')).toMatch(/2026/);
  });
});
