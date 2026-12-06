import { describe, expect, it } from 'vitest';
import { dashboardNavItems, deckNavItems, matchupNavItems, opponentsNavItems, reviewNavItems, reviewWinsNavItems } from './nav';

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
      'all-decks',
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

describe('reviewNavItems', () => {
  it('is not in the dashboard section list (a sidebar tile opens it) and holds the way back and the list', () => {
    expect(dashboardNavItems.some((item) => item.id === 'review')).toBe(false);
    expect(dashboardNavItems.at(-2)).toEqual({ id: 'all-decks', label: 'All Decks', route: '#/decks' });
    expect(dashboardNavItems.at(-1)).toEqual({ id: 'all-games', label: 'All Games', route: '#/games' });
    expect(reviewNavItems).toEqual([
      { id: 'back-to-dashboard', label: '← Back to dashboard', route: '#overview' },
      { id: 'review-queue', label: 'To review', page: true },
    ]);
    // On the wins nothing is owed: the list is Wins.
    expect(reviewWinsNavItems.map((item) => item.label)).toEqual(['← Back to dashboard', 'Wins']);
  });
});
