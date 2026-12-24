import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ColorMatchups } from './ColorMatchups';
import { PeopleMatchups } from './PeopleMatchups';
import { gamesRouteHash } from '../routes';

afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

it('keeps filters on color cells, expands observed colors and restores filters independently', async () => {
  const user = userEvent.setup();
  const groups = Array.from({ length: 8 }, (_, i) =>
    ({ group: 'Deck ' + i, names: ['Mono Red Deck ' + i], games: 1, wins: 1, losses: 0 }));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ colors: { R: groups } }) }));
  const filters = { days: 30, format: 'Ladder' };
  const totals = [
    { colors: 'R', color_label: 'Mono-Red', games: 8, wins: 8, losses: 0, win_rate: 100, pct_of_games: 80 },
    { colors: 'WU', color_label: 'Azorius', games: 2, wins: 0, losses: 2, win_rate: 0, pct_of_games: 20 },
  ];
  const view = <ColorMatchups totals={totals} filters={filters} byDeck={[{ ...totals[0], deck_name: 'My deck' }]} />;
  const { unmount } = render(view);
  const table = within(screen.getByRole('table'));
  expect(table.getByRole('link', { name: /vs My deck/ })).toHaveAttribute('href',
    gamesRouteHash({ ...filters, colors: 'R', deck: 'My deck' }));
  await user.click(await table.findByRole('button', { name: 'Show archetypes for Mono-Red' }));
  await user.click(table.getByRole('button', { name: 'Show all 8' }));
  expect(table.getByText('Mono Red Deck 7')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Mono' }));
  expect(table.queryByText('Azorius')).toBeNull();
  await user.click(screen.getByLabelText('Hide small samples'));
  unmount();
  render(view);
  expect(screen.getByRole('button', { name: 'Mono' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByLabelText('Hide small samples')).toBeChecked();
  expect(sessionStorage.getItem('tapps.overview.matchupGrid')).toBeNull();
});

it('searches beyond the snapshot, filtering repeat opponents by matches', async () => {
  const user = userEvent.setup();
  const people = Array.from({ length: 55 }, (_, i) => ({
    opponent_name: 'Person ' + i, games: i === 0 ? 2 : 1, wins: 1, losses: i === 0 ? 1 : 0,
    win_rate: i === 0 ? 50 : 100, last_played: '2026-12-08', recent: i === 0 ? ['win','loss'] : ['win'],
    last_deck: 'Dimir Control', colors: 'UB',
  }));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ people }) }));
  render(<PeopleMatchups top={people.slice(0, 50)} total={55} filters={{ days: 30 }} />);
  const search = screen.getByLabelText('Search opponents');
  await user.type(search, 'person 54');
  expect(await screen.findByText('Person 54')).toBeVisible();
  await user.click(screen.getByLabelText('Repeat opponents only'));
  expect(screen.queryByText('Person 54')).toBeNull();
  await user.clear(search);
  const table = within(screen.getByRole('table'));
  expect(table.getAllByRole('row')).toHaveLength(2);
  expect(table.getByRole('img', { name: /loss, win/ })).toHaveTextContent('LW');
  expect(table.getByRole('link', { name: 'Dimir Control' })).toHaveAttribute('href', '#/matchup/Dimir%20Control?days=30');
});
