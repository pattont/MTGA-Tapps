import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpponentDetail, OpponentGameRow } from '../api';
import { fetchOpponentDetail } from '../api';
import { OpponentDetailPage } from './OpponentDetailPage';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, fetchOpponentDetail: vi.fn() };
});

const fetchDetail = vi.mocked(fetchOpponentDetail);

function game(overrides: Partial<OpponentGameRow> = {}): OpponentGameRow {
  return {
    game_id: 'm1:game:1',
    match_id: 'm1',
    game_number: 1,
    match_wins: 1,
    match_losses: 0,
    started_at: '2026-06-01T10:00:00',
    outcome: 'win',
    duration_seconds: 600,
    total_turns: 8,
    player_turns: 4,
    opponent_turns: 4,
    raw_format: 'Traditional_Ladder',
    format_label: 'Standard Best-of-3 (Ranked)',
    best_of: 3,
    deck_name: 'Golgari Midrange',
    play_draw: 'On the play',
    player_final_life: 12,
    opponent_final_life: 0,
    ...overrides,
  };
}

function detail(games: OpponentGameRow[]): OpponentDetail {
  return {
    opponent_name: 'Them',
    summary: {
      games: games.length,
      wins: 1,
      losses: 0,
      draws: 0,
      win_rate: 100,
      matches: 1,
      match_wins: 0,
      match_losses: 1,
    } as OpponentDetail['summary'],
    games,
  };
}

beforeEach(() => {
  window.scrollTo = vi.fn();
  fetchDetail.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

async function matchRowBadge(games: OpponentGameRow[]) {
  fetchDetail.mockResolvedValue(detail(games));
  render(<OpponentDetailPage opponentName="Them" />);
  const table = await screen.findByRole('table');
  // The rollup row comes first, its games under it once opened.
  return within(within(table).getAllByRole('row')[1]);
}

describe('OpponentDetailPage Bo3 rollup', () => {
  it('reads a match by its stored result when the games disagree', async () => {
    const row = await matchRowBadge([game({ match_result: 'loss' })]);
    expect(row.getByText('Loss')).toBeInTheDocument();
  });

  it('reads a stored result that agrees', async () => {
    const row = await matchRowBadge([game({ match_result: 'win' })]);
    expect(row.getByText('Win')).toBeInTheDocument();
  });

  it('reads by the games with none stored', async () => {
    const row = await matchRowBadge([game({ match_result: null })]);
    expect(row.getByText('Win')).toBeInTheDocument();
  });

  it('reads by the games from a tracker without the field', async () => {
    const row = await matchRowBadge([game()]);
    expect(row.getByText('Win')).toBeInTheDocument();
  });
});
