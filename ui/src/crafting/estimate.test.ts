import { expect, it } from 'vitest';
import { parseDeckFinderImport } from '../deckFinderImport';
import { estimate } from './estimate';

it('prices the full deck plus the commander and sideboard, counting a companion once', () => {
  const deck = parseDeckFinderImport('Commander\n1 Leader\nDeck\n20 Plains\n3 One\n1 One // Two\nCompanion\n1 Pet\nSideboard\n1 Pet\nMaybeboard\n1 Extra')!;
  const result = estimate(deck, {
    collection: { scanned_at: '2026-12-01', unmapped: 0, owned: {} },
    rarities: { 'One // Two': 'rare', Leader: 'rare', Pet: 'common' },
    inventory: { captured_at: '2026-12-01', gems: 0, gold: 0, vault_progress: 0,
      wc_common: 8, wc_uncommon: 2, wc_rare: 0, wc_mythic: 1 },
  });
  expect(result.costs[0]).toEqual({ tier: 'common', needed: 1, available: 8, short: 0 });
  expect(result.costs[2]).toEqual({ tier: 'rare', needed: 5, available: 0, short: 5 });
  expect(result.unknown).toEqual([]);
});

it('reports unknown cards and can still price known cards before inventory is available', () => {
  const deck = parseDeckFinderImport('Deck\n4 Opt\n4 Mystery\n52 Island')!;
  const result = estimate(deck, { rarities: { Opt: 'common' }, inventory: null });
  expect(result.costs[0]).toEqual({ tier: 'common', needed: 4, available: null, short: null });
  expect(result.unknown).toEqual(['Mystery']);
});

it('deducts an owned copy only once across piles, caps surplus, and skips fully owned unknowns', () => {
  const deck = parseDeckFinderImport('Deck\n2 Opt\n2 Mystery\n56 Island\nSideboard\n2 Opt\n1 Extra')!;
  const facts = { rarities: { Opt: 'rare' as const }, inventory: {
    captured_at: '2026-12-07', gems: 0, gold: 0, vault_progress: 0,
    wc_common: 0, wc_uncommon: 0, wc_rare: 1, wc_mythic: 0,
  } };
  expect(estimate(deck, facts).costs[2].short).toBeNull();
  const result = estimate(deck, { ...facts, collection: {
    scanned_at: '2026-12-13', unmapped: 0, owned: { Opt: 2, Mystery: 4, Extra: 0 },
  } });
  expect(result.total).toBe(7);
  expect(result.owned).toBe(4);
  expect(result.unknown).toEqual(['Extra']);
  expect(result.costs[2]).toEqual({ tier: 'rare', needed: 2, available: 1, short: 1 });
});
