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
