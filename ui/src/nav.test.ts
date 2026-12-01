import { describe, expect, it } from 'vitest';
import { dashboardNavItems, deckNavItems, matchupNavItems, opponentsNavItems } from './nav';

describe('dashboardNavItems', () => {
  it('lists Matchups (id opponents) after Decks, one entry', () => {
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

  it('calls the section Matchups everywhere, and keeps its anchors', () => {
    expect(dashboardNavItems.find((item) => item.id === 'opponents')?.label).toBe('Matchups');
    expect(deckNavItems.find((item) => item.id === 'deck-opponents')?.label).toBe('Matchups');
    expect(matchupNavItems.map((item) => item.label)).toEqual(['← Back to dashboard', 'Matchup']);
    // The list of players is still Opponents.
    expect(opponentsNavItems.map((item) => item.label)).toEqual(['← Back to dashboard', 'Opponents']);
  });
});
