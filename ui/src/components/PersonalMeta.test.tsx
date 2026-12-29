import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { PersonalMeta } from './PersonalMeta';
import type { MetaResponse } from '../personalMeta';

const sample: MetaResponse = {
  period: { first: '2026-11-03', last: '2026-12-02', previous_first: '2026-10-04', previous_last: '2026-11-02' },
  current: { games: 8, wins: 4, losses: 3 },
  previous: { games: 5, wins: 3, losses: 2 },
  min_decided: 5,
  formats: [{ id: 'standard', label: 'Standard' }],
  raw_formats: [{ raw_format: 'Ladder', format_label: 'Standard BO1 (Ranked)' }],
  rows: [
    { group: 'Lifegain', names: ['Orzhov Lifegain', 'Azorius Lifegain'],
      matchups: [{ name: 'Orzhov Lifegain', format: 'Ladder', previous: false }, { name: 'Azorius Lifegain', format: 'Ladder', previous: true }], current: { games: 6, wins: 4, losses: 2 },
      previous: { games: 2, wins: 1, losses: 1 }, share: 75, previous_share: 40, change: 35,
      decks: [{ deck: 'My deck', formats: ['Ladder'], games: 6, wins: 4, losses: 2 }] },
    { group: null, names: [], matchups: [], current: { games: 2, wins: 0, losses: 1 },
      previous: { games: 3, wins: 2, losses: 1 }, share: 25, previous_share: 60, change: -35, decks: [] },
  ],
};

afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

it('shows field shares, sparse data, expandable deck records, and sends filter changes', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => sample });
  vi.stubGlobal('fetch', fetcher);
  const user = userEvent.setup();
  render(<PersonalMeta filters={{}} onUnnamed={vi.fn()} />);
  const name = await within(await screen.findByRole('table')).findByText('Lifegain');
  const help = screen.getByRole('button', { name: 'How to read this table' });
  expect(screen.queryByText(/percentage points/)).toBeNull();
  await user.click(help);
  expect(screen.getByText(/Gold bars compare current shares/)).toBeVisible();
  expect(screen.getByText(/Parentheses around win rates flag fewer than 5 decided games/)).toBeVisible();
  await user.click(help);
  expect(help).toHaveAttribute('aria-expanded', 'false');
  const row = name.closest('tr')!;
  expect(within(row).getByText('75.0%')).toBeVisible();
  expect(within(row).getByText('+35.0 pp')).toBeVisible();
  expect(screen.queryByText('Unnamed opponent decks')).toBeNull();
  expect(screen.getByText('2 unnamed (25.0%)')).toBeVisible();
  expect(screen.getByText('3 unnamed (60.0%)')).toBeVisible();
  expect(within(row).getByText('(50.0%)')).toBeVisible();
  expect(within(row).getByText('(+16.7 pp)')).toBeVisible();
  expect(within(row).getByText('4–2')).toBeVisible();
  expect(within(row).getByText('1–1')).toBeVisible();
  expect(within(row).getByRole('link', { name: 'Lifegain' })).toHaveAttribute('href', expect.stringContaining('Orzhov%20Lifegain?format=Ladder'));
  expect(screen.getByText('Orzhov Lifegain')).toBeVisible();
  expect(screen.queryByText('Azorius Lifegain')).toBeNull();
  const expander = within(row).getByRole('button', { name: 'Show deck performance' });
  await user.click(expander);
  expect(expander).toHaveAttribute('aria-expanded', 'true');
  const records = screen.getByRole('table', { name: 'Your decks against Lifegain this period' });
  expect(within(records).getByRole('link', { name: 'My deck' })).toBeVisible();
  expect(within(records).getByRole('cell', { name: '66.7%' })).toBeVisible();
  expect(screen.getByText('Standard BO1 (Ranked)')).toBeVisible();
  expect(screen.getByText('Previous only')).toBeVisible();
  const current = screen.getByRole('link', { name: 'Orzhov Lifegain' }).getAttribute('href')!;
  expect(current).toContain('format=Ladder');
  expect(current).toContain('since=2026-11-03');
  expect(current).toContain('until=2026-12-02');
  const previous = screen.getByRole('link', { name: 'Azorius Lifegain' }).getAttribute('href')!;
  expect(previous).toContain('since=2026-10-04');
  expect(previous).toContain('until=2026-11-02');
  expect(screen.getByRole('link', { name: 'Open Lifegain in the previous period' }))
    .toHaveAttribute('href', expect.stringContaining('since=2026-10-04'));
  await user.keyboard('{Enter}');
  expect(expander).toHaveAttribute('aria-expanded', 'false');
  expect(records).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Format'), 'standard');
  expect(fetcher.mock.calls.at(-1)?.[0]).toContain('format=standard');
  await user.selectOptions(screen.getByLabelText('Queue'), 'ranked');
  expect(fetcher.mock.calls.at(-1)?.[0]).toContain('queue=ranked');
  await user.selectOptions(screen.getByLabelText('Your rank'), 'Gold');
  expect(fetcher.mock.calls.at(-1)?.[0]).toContain('rank=Gold');
  await user.selectOptions(screen.getByLabelText('Queue'), 'casual');
  expect(screen.queryByLabelText('Your rank')).toBeNull();
  expect(fetcher.mock.calls.at(-1)?.[0]).not.toContain('rank=Gold');
});

it('scales bars to named archetypes before search while counting unnamed games in total shares', async () => {
  const data = {
    ...sample, current: { games: 20, wins: 6, losses: 14 },
    rows: [
      { ...sample.rows[1], current: { games: 12, wins: 0, losses: 12 }, share: 60,
        previous: { games: 1, wins: 1, losses: 0 }, previous_share: 20, change: 40 },
      { ...sample.rows[0], share: 30, change: -50, previous: { games: 4, wins: 2, losses: 2 }, previous_share: 80 },
      { group: 'Auras', names: ['Auras'], matchups: [], decks: [],
        current: { games: 2, wins: 2, losses: 0 }, previous: { games: 0, wins: 0, losses: 0 },
        share: 10, previous_share: 0, change: 10 },
    ],
  };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => data }));
  const onUnnamed = vi.fn();
  const filters = {};
  const { rerender } = render(<PersonalMeta filters={filters} onUnnamed={onUnnamed} />);
  const table = await screen.findByRole('table');
  const widths = () => Array.from(table.querySelectorAll<HTMLElement>('.meta-track i'), bar => parseFloat(bar.style.width));
  expect(widths()).toEqual([100, expect.closeTo(100 / 3)]);
  expect(within(table).getByText('30.0%')).toBeVisible();
  expect(screen.queryByText(/Faced more often|Trouble matchup/)).toBeNull();
  rerender(<PersonalMeta filters={filters} onUnnamed={onUnnamed} search="auras" />);
  expect(widths()).toEqual([expect.closeTo(100 / 3)]);
  expect(screen.getByText('12 unnamed (60.0%)')).toBeVisible();
  rerender(<PersonalMeta filters={filters} onUnnamed={onUnnamed} search="unnamed" />);
  expect(screen.getByText(/No opponent decks match/)).toBeVisible();
  expect(screen.queryByRole('table')).toBeNull();
});

it('keeps the review links and omits the table and highlights when all opponents are unnamed', async () => {
  const current = { games: 9, wins: 2, losses: 7 };
  const previous = { games: 0, wins: 0, losses: 0 };
  const unnamed = { ...sample.rows[1], current, previous, share: 100, previous_share: null, change: null };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    ...sample, current, previous, rows: [unnamed],
  }) }));
  render(<PersonalMeta filters={{}} onUnnamed={vi.fn()} />);
  expect(await screen.findByText(/All opponent decks are unnamed/)).toBeVisible();
  expect(screen.getByText('9 unnamed (100.0%)')).toBeVisible();
  expect(screen.queryByText(/0 unnamed/)).toBeNull();
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.queryByText(/Faced more often/)).toBeNull();
});

it('omits empty rankings and highlights when there are no games this period', async () => {
  const previous = { ...sample.rows[0], current: { games: 0, wins: 0, losses: 0 }, decks: [], share: null, change: null };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    ...sample, current: previous.current, rows: [previous],
  }) }));
  render(<PersonalMeta filters={{}} onUnnamed={vi.fn()} />);
  expect(await screen.findByText('Lifegain')).toBeVisible();
  expect(screen.queryByText('Most faced')).toBeNull();
  expect(screen.queryByText('Best deck')).toBeNull();
  expect(screen.getByText('Previous period only')).toBeVisible();
  expect(screen.getByRole('table').querySelector('.meta-track')).toBeNull();
});

it('opens the exact current and previous unnamed games, including page and queue filters', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => sample });
  vi.stubGlobal('fetch', fetcher);
  const inspect = vi.fn();
  const user = userEvent.setup();
  render(<PersonalMeta filters={{ deck: 'My deck', format: 'Ladder', since: '2026-11-03', until: '2026-12-02' }}
    onUnnamed={inspect} />);
  await screen.findByRole('table');
  expect(screen.queryByLabelText('Period')).toBeNull();
  expect(screen.queryByLabelText('Format')).toBeNull();
  expect(fetcher.mock.calls[0][0]).toContain('deck=My+deck&raw_format=Ladder&since=2026-11-03&until=2026-12-02');
  await user.selectOptions(screen.getByLabelText('Queue'), 'ranked');
  await user.selectOptions(screen.getByLabelText('Your rank'), 'Diamond');
  await user.click(await screen.findByRole('button', { name: /2 unnamed games in the current period/ }));
  await user.click(screen.getByRole('button', { name: /3 unnamed games in the previous period/ }));
  const params = inspect.mock.calls.map(([, query]) => Object.fromEntries(new URLSearchParams(query)));
  const scope = { deck: 'My deck', raw_format: 'Ladder', queue: 'ranked', rank: 'Diamond' };
  expect(params).toEqual([
    { ...scope, since: '2026-11-03', until: '2026-12-02' },
    { ...scope, since: '2026-10-04', until: '2026-11-02' },
  ]);
});

it('links the best pairing and incomplete plans without charting weekly data on the cards', async () => {
  const row = { ...sample.rows[0], plans: { 'My deck': 'changed' }, trend: [2, 0, 6] };
  const data = { ...sample, rows: [row], weeks: [
    { first: '2026-10-27', last: '2026-11-02', games: 5 },
    { first: '2026-11-03', last: '2026-11-09', games: 0 },
    { first: '2026-11-10', last: '2026-11-16', games: 8 },
  ] };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => data }));
  const user = userEvent.setup();
  render(<PersonalMeta filters={{}} onUnnamed={vi.fn()} />);
  expect(await screen.findByText('Faced more often')).toBeVisible();
  const table = screen.getByRole('table');
  const href = '#/matchup/Orzhov%20Lifegain?deck=My+deck&format=Ladder&since=2026-11-03&until=2026-12-02';
  expect(within(table).getByRole('link', { name: 'My deck' })).toHaveAttribute('href', href);
  expect(screen.queryByRole('img', { name: /Field share over time/ })).toBeNull();
  expect(table.querySelector('.meta-track i')).toHaveStyle({ width: '100%' });
  const highlight = screen.getByText('Faced more often').closest('a')!;
  expect(highlight).toHaveTextContent('Current record 4–2 · 67% wins');
  expect(highlight).toHaveTextContent(/Previous\s*40\.0%\s*2 of 5 games/);
  expect(highlight).toHaveTextContent(/Current\s*75\.0%\s*6 of 8 games/);
  await user.click(screen.getByRole('button', { name: /Bo3 sideboard plans/ }));
  expect(screen.getByRole('link', { name: /List changed/ })).toHaveAttribute('href', href + '&tab=sideboard');
});

it('explains a larger share even when the encounter count and win rate both fell', async () => {
  const data = {
    ...sample,
    previous: { games: 166, wins: 74, losses: 92 },
    current: { games: 77, wins: 40, losses: 37 },
    rows: [{
      ...sample.rows[0],
      previous: { games: 14, wins: 7, losses: 7 }, previous_share: 8.4,
      current: { games: 7, wins: 2, losses: 5 }, share: 9.1, change: 0.7,
    }],
  };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => data }));
  render(<PersonalMeta filters={{}} onUnnamed={vi.fn()} />);
  const card = await screen.findByRole('link', { name: /Faced more often/ });
  expect(card).toHaveTextContent('Current record 2–5 · 29% wins');
  expect(card).toHaveTextContent(/Previous\s*8\.4%\s*14 of 166 games/);
  expect(card).toHaveTextContent(/Current\s*9\.1%\s*7 of 77 games/);
});

it('requires enough games for trouble and distinguishes new and disappeared archetypes', async () => {
  const empty = { games: 0, wins: 0, losses: 0 };
  const rows = [
    { ...sample.rows[0], group: 'Sparse', current: { games: 4, wins: 0, losses: 4 }, change: 38 },
    { ...sample.rows[0], current: { games: 5, wins: 1, losses: 4 }, previous: empty, previous_share: 0 },
    { ...sample.rows[0], group: 'Gone', current: empty, previous: { games: 5, wins: 2, losses: 3 }, change: -30, share: 0 },
  ];
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...sample, rows }) }));
  render(<PersonalMeta filters={{}} onUnnamed={vi.fn()} />);
  expect(await screen.findByText('Faced more often · Trouble matchup')).toBeVisible();
  expect(screen.getByText('New')).toBeVisible();
  expect(screen.getByText('Disappeared')).toBeVisible();
  const fewer = screen.getByText('Faced less often').closest('a')!;
  expect(fewer.hash).toContain('since=2026-10-04');
  expect(fewer).toHaveTextContent('No games this period');
  expect(fewer).toHaveTextContent(/Current\s*0\.0%\s*0 of 8 games/);
});

const ladder = {
  format: 'standard', best_of: 1, current: sample.current, min_decided: 5,
  start: '2026-11-03T14:00:00+00:00', through: '2026-12-02T16:00:00+00:00',
  since: '2026-11-03', until: '2026-12-02', ladder_total: 100, unnamed: 2, other: 0,
  rows: [
    { ...sample.rows[0], ladder: 25, ladder_share: 25, difference: 50 },
    { group: 'Auras', names: ['Mono-White Auras'], ladder: 75, ladder_share: 75, difference: -75,
      current: { games: 0, wins: 0, losses: 0 }, share: 0, decks: [] },
  ],
};

it('compares ranked matches on demand, preserves scope, and filters unseen archetypes without recomputing shares', async () => {
  const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes('comparison=ladder') ? ladder : sample }));
  vi.stubGlobal('fetch', fetcher);
  const user = userEvent.setup();
  const inspect = vi.fn();
  render(<PersonalMeta filters={{ days: 7 }} onUnnamed={inspect} />);
  await screen.findByRole('table');
  expect(fetcher).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button', { name: 'Ladder comparison' }));
  const table = await screen.findByRole('table', { name: 'Ladder comparison' });
  expect(screen.getByRole('button', { name: 'Ladder comparison' })).toHaveFocus();
  const query = new URL(fetcher.mock.calls.at(-1)![0], 'http://localhost').searchParams;
  expect(Object.fromEntries(query)).toMatchObject({ format: 'standard', best_of: '1', queue: 'ranked', days: '7' });
  const row = within(table).getByText('Lifegain').closest('tr')!;
  expect(within(row).getByText('+50.0 pp')).toBeVisible();
  expect(within(row).getByRole('link', { name: 'My deck' })).toHaveAttribute('href', expect.stringContaining('group=1'));
  await user.click(within(row).getByRole('button'));
  expect(screen.getByRole('table', { name: 'Your ranked matches against Lifegain' })).toBeVisible();
  await user.click(screen.getByText('2 unnamed'));
  expect(inspect).toHaveBeenCalledWith(expect.anything(), query.toString());
  await user.click(screen.getByLabelText(/Only decks/));
  expect(screen.queryByText('Lifegain')).toBeNull();
  expect(screen.getByText('Not faced')).toBeVisible();
  expect(screen.getByText('-75.0 pp')).toBeVisible();
  await user.selectOptions(screen.getByLabelText('Rank'), 'Gold');
  await screen.findByText('Lifegain');
  expect(fetcher.mock.calls.at(-1)![0]).toContain('rank=Gold');
  await user.click(screen.getByRole('button', { name: 'Previous period' }));
  expect(await screen.findByRole('table', { name: 'Personal meta field' })).toBeVisible();
});

it('keeps the exact page queue and explains when there is no comparison', async () => {
  const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes('comparison=ladder')
    ? { message: 'Choose a ranked constructed queue in the page filters.' } : sample }));
  vi.stubGlobal('fetch', fetcher);
  render(<PersonalMeta filters={{ deck: 'Angels', format: 'Play' }} onUnnamed={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: 'Ladder comparison' }));
  expect(await screen.findByText(/Choose a ranked/)).toBeVisible();
  expect(screen.queryByLabelText('Match type')).toBeNull();
  expect(fetcher.mock.calls.at(-1)![0]).toContain('deck=Angels&raw_format=Play');
});
