import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LandAvailability } from './LandAvailability';

const deck = {
  available: true, source_game_id: 'g', text: null,
  main_deck: [
    { display_name: 'Island', quantity: 22, type_category: 'Land' },
    { display_name: 'Hare Apparent', quantity: 38, type_category: 'Creature' },
  ],
  sideboard: [{ display_name: 'Plains', quantity: 1, type_category: 'Land' }],
};
const history = [{
  label: '3 lands by turn 3', threshold: 3, games: 10, on_time_games: 6,
  on_time_pct: 60, on_time_win_rate: 50, behind_games: 4, behind_win_rate: 25,
}];

afterEach(() => vi.unstubAllGlobals());

it('uses only the registered library and compares nearby counts in percentage points', async () => {
  const fetchOdds = vi.fn(async (url: string) => {
    const count = Number(new URL(url, 'http://localhost').searchParams.get('sources'));
    return Response.json({ rows: [
      { sources: count - 1, play: 0.680, draw: 0.761 },
      { sources: count, play: 0.719, draw: 0.796 },
      { sources: count + 1, play: 0.755, draw: 0.828 },
    ] });
  });
  vi.stubGlobal('fetch', fetchOdds);
  render(<LandAvailability deck={deck} rows={history} />);
  const table = within(await screen.findByRole('table', { name: /Chance/ }));
  expect(fetchOdds).toHaveBeenCalledWith('/api/mana-odds?size=60&sources=22&need=3&turn=3', expect.anything());
  expect(table.getByText('Current').closest('tr')).toHaveTextContent('71.9%');
  expect(table.getByText('+3.6').closest('td')).toHaveTextContent('75.5%');
  expect(table.getByText('-3.5').closest('td')).toHaveTextContent('76.1%');
  fireEvent.change(screen.getByLabelText('Draw target'), { target: { value: '4' } });
  await screen.findByText('Current');
  expect(fetchOdds).toHaveBeenLastCalledWith('/api/mana-odds?size=60&sources=22&need=4&turn=4', expect.anything());
  fireEvent.change(screen.getByLabelText('Draw target'), { target: { value: 'custom' } });
  fireEvent.change(screen.getByLabelText('Sources in deck'), { target: { value: '13' } });
  fireEvent.change(screen.getByLabelText('See at least'), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  expect(fetchOdds).toHaveBeenLastCalledWith('/api/mana-odds?size=60&sources=13&need=2&turn=3', expect.anything());
  await screen.findByText('Selected');
});

it('keeps history visible without a list or when the odds endpoint fails', async () => {
  const fetchOdds = vi.fn(async () => new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetchOdds);
  const { rerender } = render(<LandAvailability deck={{ ...deck, available: false }} rows={history} />);
  expect(screen.getByText('3 lands by turn 3')).toBeVisible();
  expect(fetchOdds).not.toHaveBeenCalled();
  rerender(<LandAvailability deck={deck} rows={history} />);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.getByText('3 lands by turn 3')).toBeVisible();
});

const profile = {
  deck_size: 60, lands: 22, normal_games: 10, flood_games: 1, screw_games: 0, classified_games: 11,
};

it('uses the milestone sample for the entire section on Overview', () => {
  const with_turns = { normal_games: 9, flood_games: 1, screw_games: 0 };
  const { container } = render(<LandAvailability profile={{ ...profile, with_turns }} rows={history} />);
  expect(screen.queryByText(/classified games/)).toBeNull();
  expect(screen.getByText('10 games with turn data')).toBeVisible();
  expect(screen.queryByText(/22 lands/)).toBeNull();
  expect(screen.queryByLabelText('Draw target')).toBeNull();
  const legend = within(screen.getByRole('region', { name: 'Land draw profile' }));
  expect(legend.getByText('Normal').parentElement).toHaveTextContent('90.0%9 games');
  expect(legend.getByText('Flood').parentElement).toHaveTextContent('10.0%1 game');
  expect(legend.getByText('Mana screw').parentElement).toHaveTextContent('0.0%0 games');
  expect(container.querySelectorAll('.land-split > span')).toHaveLength(2);
});

it('never labels the full split with a smaller game count on older trackers', () => {
  const { rerender } = render(<LandAvailability profile={profile} rows={history} />);
  expect(screen.getByText('10 games with turn data')).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Land draw profile' })).toBeNull();
  expect(screen.getByText(/Restart the updated tracker/)).toBeVisible();
  rerender(<LandAvailability profile={{ ...profile, classified_games: 10, normal_games: 9 }} rows={history} />);
  expect(screen.getByText('90.0%')).toBeVisible();
});

it('shows deck composition, sorts the bars numerically and keeps missing rates unknown', () => {
  const early = {
    ...history[0], label: '2 lands by turn 2', threshold: 2, on_time_games: 10,
    on_time_pct: 100, behind_games: 0, behind_win_rate: null,
  };
  const with_turns = { normal_games: 8, flood_games: 1, screw_games: 1 };
  render(<LandAvailability deck={{ ...deck, available: false }} profile={{ ...profile, with_turns }} rows={[early, ...history]} />);
  expect(screen.getByText('80.0%')).toBeVisible();
  expect(screen.getByText('22 lands / 60 cards (37%)')).toBeVisible();
  const table = within(screen.getByRole('table', { name: 'Deck land availability' }));
  const headers = table.getAllByRole('columnheader');
  expect(headers).toHaveLength(5);
  expect(headers[3]).toHaveAccessibleName('Win % on time');
  expect(headers[4]).toHaveAccessibleName('Win % behind');
  const cells = within(table.getAllByRole('row')[1]).getAllByRole('cell');
  expect(cells[1]).toHaveTextContent('100.0%');
  expect(cells[4]).toHaveTextContent('—');
  fireEvent.click(table.getByRole('button', { name: 'On time' }));
  const first = table.getAllByRole('row')[1];
  expect(first).toHaveTextContent('3 lands by turn 3');
  expect(first.querySelector('.land-on-time span span')).toHaveStyle({ width: '60%' });
});

it('leaves out the bar and counts when no games qualify', () => {
  render(<LandAvailability profile={profile} rows={[]} />);
  expect(screen.queryByRole('region', { name: 'Land draw profile' })).toBeNull();
  expect(screen.queryByText(/with turn data/)).toBeNull();
  expect(screen.getByText(/Not enough turn-tagged/)).toBeVisible();
});
