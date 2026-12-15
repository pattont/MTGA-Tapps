import { expect, it } from 'vitest';
import { parseDeckFinderImport } from '../deckFinderImport';
import { collection, estimate, withFacts } from './estimate';

it('combines printings, counts the companion once and excludes ordinary basics and maybeboard', () => {
  const cards = collection(JSON.stringify({ export_date: '2026-12-01', cards: [
    { name: 'One', count: 1 }, { name: 'One // Two', count: 2 },
  ] }));
  const deck = parseDeckFinderImport('Commander\n1 Leader\nDeck\n20 Plains\n4 One\nCompanion\n1 Pet\nSideboard\n1 Pet\nMaybeboard\n1 Extra')!;
  const result = estimate(deck, withFacts(cards, { rarities: { One: 'rare', Leader: 'rare' }, inventory: null }));
  expect(result.total).toBe(6);
  expect(result.owned).toBe(3);
  expect(result.costs[2]).toEqual({ tier: 'rare', needed: 2, available: null });
  expect(result.message).toMatch(/unknown/);
  expect(() => collection('{"cards":[]}')).toThrow();
});
