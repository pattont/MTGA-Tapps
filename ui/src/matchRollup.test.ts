import { describe, expect, it } from 'vitest';
import { groupRecentGames, rollUpMatches, sumOrNull, unionColors } from './matchRollup';
import type { RecentGameWithDrawQuality } from './recentGameColumns';

function game(id: string, extra: Partial<RecentGameWithDrawQuality> = {}): RecentGameWithDrawQuality {
  return {
    game_id: id,
    started_at: '2026-11-01T18:00:00',
    deck_name: 'Golgari Midrange',
    format_label: 'Standard Best-of-3',
    outcome: 'win',
    mulligans: 0,
    duration_seconds: 300,
    total_turns: 8,
    cards_seen: 15,
    lands_seen: 6,
    land_seen_pct: 40,
    flood_reasons: [],
    is_flood: false,
    ...extra,
  };
}

describe('the Bo3 rollup', () => {
  it('rolls a match up into one row in the place of its newest game, its games under it by number', () => {
    const rows = [
      game('g2', { match_id: 'm1', best_of: 3, game_number: 2, started_at: '2026-11-01T18:20:00', outcome: 'loss', opp_colors: 'R', is_flood: true }),
      game('solo', { match_id: 'm2', best_of: 1, started_at: '2026-11-01T18:10:00' }),
      game('g1', { match_id: 'm1', best_of: 3, game_number: 1, started_at: '2026-11-01T18:00:00', opp_colors: 'U', mulligans: 1 }),
    ];
    const grouped = groupRecentGames(rows);
    expect(grouped.map((row) => row.game_id)).toEqual(['g1', 'solo']);
    const match = grouped[0];
    expect(match.match_row).toBe(true);
    expect(match.sub_games?.map((row) => [row.game_id, row.game_label])).toEqual([
      ['g1', 'Game 1'],
      ['g2', 'Game 2'],
    ]);
    // The match starts with game 1; the totals add its games up.
    expect(match.started_at).toBe('2026-11-01T18:00:00');
    expect(match.total_turns).toBe(16);
    expect(match.duration_seconds).toBe(600);
    expect(match.mulligans).toBe(1);
    expect(match.cards_seen).toBe(30);
    expect(match.lands_seen).toBe(12);
    expect(match.land_seen_pct).toBe(40);
    expect(match.opp_colors).toBe('UR');
    expect(match.is_flood).toBe(true);
    // A Bo1 game passes through untouched.
    expect(grouped[1]).toBe(rows[1]);
  });

  it('only uses the recorded Game 1 for match turn order, even when the view starts later', () => {
    const later = game('g2', { match_id: 'm', best_of: 3, game_number: 2, went_first: 0 });
    const first = game('g1', { match_id: 'm', best_of: 3, game_number: 1, went_first: 1 });
    expect(groupRecentGames([later, first])[0].went_first).toBe(1);
    expect(groupRecentGames([later])[0].went_first).toBeNull();
    expect(groupRecentGames([later, { ...first, went_first: null }])[0].went_first).toBeNull();
    expect(later.went_first).toBe(0);
  });

  it('keeps a Bo3 with one game in view a match row, so its result is the match\'s', () => {
    const grouped = groupRecentGames([
      game('g1', { match_id: 'm1', best_of: 3, game_number: 1, outcome: 'win', match_wins: 1, match_losses: 0, match_result: 'loss' }),
    ]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0].match_row).toBe(true);
    expect(grouped[0].sub_games).toHaveLength(1);
    // Quit at the sideboard screen: 1–0 in games, the match lost.
    expect(grouped[0].outcome).toBe('loss');
    expect(grouped[0].sub_games?.[0].outcome).toBe('win');
  });

  it('takes the side ahead without a stored result, and lets each page add its own totals', () => {
    const rows = [
      { game_id: 'a', match_id: 'm', best_of: 3, game_number: 1, started_at: '1', outcome: 'loss', match_wins: 2, match_losses: 1, life: 3 },
      { game_id: 'b', match_id: 'm', best_of: 3, game_number: 2, started_at: '2', outcome: 'win', match_wins: 2, match_losses: 1, life: 7 },
    ];
    const [match] = rollUpMatches(rows, (games) => ({ life: games[games.length - 1].life }));
    expect(match.outcome).toBe('win');
    expect(match.life).toBe(7);
  });

  it('adds up and unions what it can', () => {
    expect(sumOrNull([null, undefined])).toBeNull();
    expect(sumOrNull([1, null, 2])).toBe(3);
    expect(unionColors(['RG', 'W', undefined])).toBe('WRG');
    expect(unionColors(['C', ''])).toBe('C');
    expect(unionColors(['C', 'U'])).toBe('U');
  });
});
