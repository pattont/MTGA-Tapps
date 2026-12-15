import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameDetail, GameParticipantStatsRow } from '../api';
import { damageBasisOf, damageCoverage, damageTitle, isNewDamageCount, oldDamageExplanation, OLD_DAMAGE_TOOLTIP } from '../damageCount';
import { GameDetailPage } from './GameDetailPage';

function stats(role: string, fields: Partial<GameParticipantStatsRow>): GameParticipantStatsRow {
  return {
    role,
    attack_steps: 2,
    attacking_creatures: 3,
    attackers_lost: 0,
    blocking_creatures: 0,
    blockers_lost: 0,
    damage_dealt: 7,
    damage_taken: 4,
    life_lost: 4,
    self_damage: 0,
    life_gained: 0,
    cards_played: 5,
    cards_drawn: 6,
    cards_discarded: 0,
    cards_milled: 0,
    cards_exiled: 0,
    ...fields,
  };
}

function game(participantStats: GameParticipantStatsRow[]): GameDetail {
  const timing = { total_seconds: null, turns_timed: 0, avg_seconds: null };
  return {
    game: {
      game_id: 'g1',
      match_id: 'm1',
      game_number: 1,
      started_at: '2026-11-20T20:00:00',
      ended_at: null,
      duration_seconds: 600,
      total_turns: 9,
      player_turns: 5,
      opponent_turns: 4,
      outcome: 'win',
      outcome_reason: null,
      raw_format: 'Ladder',
      format_label: 'Standard (Ranked)',
      best_of: 1,
    },
    player: { role: 'player', deck_name: 'Test Deck' },
    opponent: { role: 'opponent' },
    participant_stats: participantStats,
    opening_hand: [],
    drawn: [],
    draw_quality: { total_draws: 0, identified_draws: 0, land_draws: 0, land_draw_pct: null, is_flood: false },
    turn_timing: { player: timing, opponent: timing },
    turns: [],
    cards_played: [],
    opponent_cards: [],
    timeline: [],
    life_curve: [],
  } as GameDetail;
}

function serve(detail: GameDetail) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const body = String(url).startsWith('/api/game?') ? detail : {};
      return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('damage counted the new way or the old way', () => {
  it('tells the kinds apart by damage_to_permanents and damage_basis', () => {
    expect(isNewDamageCount({ damage_to_permanents: 0 })).toBe(true);
    expect(isNewDamageCount({ damage_to_permanents: null })).toBe(false);
    expect(isNewDamageCount({})).toBe(false);
    expect(damageBasisOf({ damage_basis: 'new' })).toBe('new');
    expect(damageBasisOf({})).toBe('old');
  });

  it('says how many games an average covers when fewer than the row shows, in one wording', () => {
    expect(damageCoverage(4, 6)).toBe('Damage figures from 4 of 6 games');
    expect(damageCoverage(6, 6)).toBeNull();
    expect(damageTitle({ damage_basis: 'new', damage_games: 6 }, 6)).toBeUndefined();
    expect(damageTitle({ damage_basis: 'new', damage_games: 4 }, 6)).toBe('Damage figures from 4 of 6 games');
    expect(damageTitle({ damage_basis: 'old', damage_games: 2 }, 6)).toBe(
      `Damage figures from 2 of 6 games. ${OLD_DAMAGE_TOOLTIP}`,
    );
  });

  it('shows a new game’s damage to permanents and life paid, and no note', async () => {
    serve(
      game([
        stats('player', { damage_to_permanents: 3, life_paid: 2 }),
        stats('opponent', { damage_to_permanents: 0, life_paid: null }),
      ]),
    );
    render(<GameDetailPage gameId="g1" />);
    expect(await screen.findByText('Damage to creatures & planeswalkers')).toBeInTheDocument();
    expect(screen.getByText('Life paid')).toBeInTheDocument();
    expect(screen.queryByText('Old count')).not.toBeInTheDocument();
  });

  it('includes the sample size for older deck averages', () => {
    expect(oldDamageExplanation(24)).toBe(`Damage averages cover 24 games. ${OLD_DAMAGE_TOOLTIP}`);
    expect(oldDamageExplanation(1)).toContain('1 game.');
  });

  it('keeps older damage details tucked inside Life until requested', async () => {
    serve(game([stats('player', { damage_dealt: 16 }), stats('opponent', {})]));
    render(<GameDetailPage gameId="g1" />);
    const toggle = await screen.findByRole('button', { name: 'Old count' });
    expect(toggle.closest('table')).toHaveAccessibleName('Life stats by seat');
    expect(toggle).toHaveAttribute('title', OLD_DAMAGE_TOOLTIP);
    const note = screen.getByText(OLD_DAMAGE_TOOLTIP);
    expect(note).not.toBeVisible();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(note).toBeVisible();
    fireEvent.click(toggle);
    expect(note).not.toBeVisible();
    expect(screen.queryByText('Life paid')).not.toBeInTheDocument();
  });
});
