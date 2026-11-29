import { describe, expect, it } from 'vitest';
import { dashboardNavItems } from './nav';

describe('dashboardNavItems', () => {
  it('lists Opponents after Decks and no Matchups entry', () => {
    expect(dashboardNavItems.map((item) => item.id)).toEqual([
      'overview',
      'trend',
      'rank-progress',
      'recent-games',
      'decks',
      'opponents',
      'land-drops',
      'habits',
      'brawl',
      'formats',
      'challenges',
      'days',
      'all-games',
    ]);
  });
});
