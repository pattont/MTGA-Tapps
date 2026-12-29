import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { RankProgressRow } from '../api';
import { RankProgressChart } from './RankProgressChart';

function makeRow(overrides: Partial<RankProgressRow>): RankProgressRow {
  return {
    id: 1,
    captured_at: '2026-07-01T10:00:00Z',
    season_ordinal: 42,
    rank_class: 'Gold',
    rank_level: 4,
    rank_step: 1,
    rank_steps: 6,
    raw_step: 1,
    rank_score: 49,
    rank_label: 'Gold 4 (1/6)',
    matches_won: 3,
    matches_lost: 1,
    mythic_percentile: null,
    mythic_rank: null,
    game_id: null,
    outcome: null,
    best_of: 1,
    deck_name: null,
    ...overrides,
  };
}

describe('RankProgressChart', () => {
  const rows = [
    makeRow({ id: 1 }),
    makeRow({
      id: 2,
      captured_at: '2026-07-02T10:00:00Z',
      raw_step: 2,
      rank_step: 2,
      rank_score: 50,
      rank_label: 'Gold 4 (2/6)',
      matches_won: 4,
    }),
  ];

  it('shows the empty state without snapshots', () => {
    render(<RankProgressChart rows={[]} />);

    expect(
      screen.getByText('No constructed rank snapshots have been captured yet.'),
    ).toBeInTheDocument();
  });

  it('labels the svg with a data summary', () => {
    const { container } = render(<RankProgressChart rows={rows} />);

    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('aria-label', 'Rank progress across 2 snapshots, currently Gold 4 (2/6)');
  });

  it('zooms to divisions, highlights promotions and explores the full ladder', () => {
    const promoted = makeRow({ id: 3, rank_level: 3, rank_score: 55, raw_step: 1, deck_name: 'Sparks',
      best_of: 3, outcome: 'win', match_result: 'loss' });
    const { container } = render(<RankProgressChart rows={[...rows, promoted]} />);
    expect(container.querySelector('.trend-line')?.getAttribute('d')).toContain('H');
    expect(container.querySelectorAll('.trend-point-high')).toHaveLength(1);
    expect(screen.queryByText('Bronze')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Full ladder'));
    expect(screen.getByText('Bronze')).toBeInTheDocument();
    fireEvent.focus(screen.getByRole('img'));
    expect(screen.getByRole('status')).toHaveTextContent('Promoted');
    expect(screen.getByRole('status')).toHaveTextContent('Match loss');
    expect(screen.getByRole('status')).toHaveTextContent('Sparks');
    fireEvent.keyDown(screen.getByRole('img'), { key: 'ArrowLeft' });
    expect(screen.getByRole('status')).not.toHaveTextContent('Promoted');
  });

  it('separates Mythic measures and treats smaller leaderboard places as better', () => {
    const mythic = [null, 800, 400, 650].map((place, i) => makeRow({
      id: 10 + i, rank_class: 'Mythic', rank_score: 120, mythic_rank: place, mythic_percentile: 98,
    }));
    render(<RankProgressChart rows={[...rows, ...mythic]} />);
    expect(screen.getByText('Mythic #400')).toBeInTheDocument();
    const scale = screen.getByLabelText('Rank chart scale');
    fireEvent.change(scale, { target: { value: 'place' } });
    expect(screen.getByText('3 rank snapshots')).toBeInTheDocument();
    expect(screen.getByText('#400')).toBeInTheDocument();
    fireEvent.change(scale, { target: { value: 'percentile' } });
    expect(screen.getByText('1 rank snapshot')).toBeInTheDocument();
    expect(screen.getByText('98%')).toBeInTheDocument();
  });

  it('keeps the recorded match totals separate from repeated snapshots and filtered results', () => {
    const record = { matches: 8, wins: 2, losses: 6, win_rate: 25, longest_win: 1, longest_loss: 5 };
    render(<RankProgressChart rows={rows} season={record} all={record} filtered />);
    expect(screen.getByText('Filtered record')).toBeInTheDocument();
    expect(screen.getByText('25% in 8 matches')).toBeInTheDocument();
    expect(screen.getByText('2 rank snapshots')).toBeInTheDocument();
    expect(screen.queryByText(/All seasons/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText(/Overview filters/));
    expect(screen.getByText('5 losses')).toBeVisible();
  });
});
