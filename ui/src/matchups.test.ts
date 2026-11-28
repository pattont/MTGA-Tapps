import { describe, expect, it } from 'vitest';
import type { MatchupRow } from './api';
import { LOW_SAMPLE, groupMatchups, hasBo3, rateOf, usableMatchupRows } from './matchups';

function row(overrides: Partial<MatchupRow>): MatchupRow {
  return {
    deck_name: 'Boros Mouse',
    opponent_deck: 'Mono-Green Landfall',
    games: 0,
    wins: 0,
    losses: 0,
    win_rate: null,
    g1_wins: 0,
    g1_losses: 0,
    later_wins: 0,
    later_losses: 0,
    ...overrides,
  };
}

describe('LOW_SAMPLE', () => {
  it('is five decided games', () => {
    expect(LOW_SAMPLE).toBe(5);
  });
});

describe('rateOf', () => {
  it('is null with no decided games', () => {
    expect(rateOf(0, 0)).toEqual({ wins: 0, losses: 0, rate: null });
  });

  it('is the share of decided games won, as a percentage', () => {
    expect(rateOf(2, 1).rate).toBeCloseTo(66.667, 2);
  });
});

describe('groupMatchups', () => {
  it('sums every own deck under its opponent deck', () => {
    const groups = groupMatchups([
      row({ deck_name: 'Boros Mouse', games: 4, wins: 3, losses: 1, g1_wins: 1, g1_losses: 0, later_wins: 1 }),
      row({ deck_name: 'Dimir Tempo', games: 6, wins: 2, losses: 3, g1_losses: 2, later_wins: 1, later_losses: 1 }),
    ]);
    expect(groups).toHaveLength(1);
    const [group] = groups;
    expect(group.opponentDeck).toBe('Mono-Green Landfall');
    expect(group.games).toBe(10);
    expect(group.wins).toBe(5);
    expect(group.losses).toBe(4);
    expect(group.winRate).toBeCloseTo(55.556, 2);
    expect(group.g1).toEqual({ wins: 1, losses: 2, rate: (100 * 1) / 3 });
    expect(group.later).toEqual({ wins: 2, losses: 1, rate: (100 * 2) / 3 });
  });

  it('lists a group’s decks by games, most first', () => {
    const [group] = groupMatchups([
      row({ deck_name: 'Boros Mouse', games: 2, wins: 1, losses: 1 }),
      row({ deck_name: 'Dimir Tempo', games: 7, wins: 4, losses: 3 }),
    ]);
    expect(group.decks.map((deck) => deck.deck_name)).toEqual(['Dimir Tempo', 'Boros Mouse']);
  });

  it('orders groups by games and keeps the Not named group last', () => {
    const groups = groupMatchups([
      row({ opponent_deck: null, games: 41, wins: 22, losses: 19 }),
      row({ opponent_deck: 'Orzhov Sacrifice', games: 3, wins: 2, losses: 1 }),
      row({ opponent_deck: 'Mono-Green Landfall', games: 14, wins: 9, losses: 5 }),
    ]);
    expect(groups.map((group) => group.opponentDeck)).toEqual([
      'Mono-Green Landfall',
      'Orzhov Sacrifice',
      null,
    ]);
  });

  it('gives a group with no decided games no win rate', () => {
    const [group] = groupMatchups([row({ games: 2 })]);
    expect(group.winRate).toBeNull();
  });
});

describe('hasBo3', () => {
  it('is false when no row has a Bo3 game', () => {
    expect(hasBo3([row({ games: 3, wins: 2, losses: 1 })])).toBe(false);
    expect(hasBo3([])).toBe(false);
  });

  it('is true when any row has a game 1 or games 2-3 result', () => {
    expect(hasBo3([row({ games: 3 }), row({ games: 2, later_losses: 1 })])).toBe(true);
    expect(hasBo3([row({ games: 1, g1_wins: 1 })])).toBe(true);
  });
});

describe('usableMatchupRows', () => {
  it('treats a missing list as empty', () => {
    expect(usableMatchupRows(undefined)).toEqual([]);
    expect(usableMatchupRows(null)).toEqual([]);
  });

  it('drops rows in an older tracker’s shape', () => {
    const current = row({ games: 2, wins: 1, losses: 1 });
    const old = { deck_name: 'Boros Mouse', opponent_archetype: 'Aggro', games: 3, wins: 1, losses: 2 };
    expect(usableMatchupRows([old as unknown as MatchupRow, current])).toEqual([current]);
  });

  it('fills missing Bo3 counts with zero', () => {
    const partial = { deck_name: 'Boros Mouse', opponent_deck: null, games: 2, wins: 1, losses: 1, win_rate: 50 };
    expect(usableMatchupRows([partial as unknown as MatchupRow])).toEqual([
      row({ opponent_deck: null, games: 2, wins: 1, losses: 1, win_rate: 50 }),
    ]);
  });
});
