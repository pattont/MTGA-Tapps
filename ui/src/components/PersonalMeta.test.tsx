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
  expect(screen.getByText('Unnamed opponent decks')).toBeVisible();
  expect(screen.getByText('(0.0%)')).toBeVisible();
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

it('compares field shares on one scale even when the most common row is hidden by search', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => sample }));
  const onUnnamed = vi.fn();
  const filters = {};
  const { rerender } = render(<PersonalMeta filters={filters} onUnnamed={onUnnamed} />);
  const table = await screen.findByRole('table');
  const widths = () => Array.from(table.querySelectorAll<HTMLElement>('.meta-track i'), bar => parseFloat(bar.style.width));
  expect(widths()).toEqual([100, expect.closeTo(100 / 3)]);
  rerender(<PersonalMeta filters={filters} onUnnamed={onUnnamed} search="unnamed" />);
  expect(widths()).toEqual([expect.closeTo(100 / 3)]);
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
  await user.click(await screen.findByRole('button', { name: 'Unnamed opponent decks' }));
  await user.click(screen.getByRole('button', { name: /3 unnamed games in the previous period/ }));
  const params = inspect.mock.calls.map(([, query]) => Object.fromEntries(new URLSearchParams(query)));
  const scope = { deck: 'My deck', raw_format: 'Ladder', queue: 'ranked', rank: 'Diamond' };
  expect(params).toEqual([
    { ...scope, since: '2026-11-03', until: '2026-12-02' },
    { ...scope, since: '2026-10-04', until: '2026-11-02' },
  ]);
});

it('links the best pairing and incomplete plans, and shows actual weeks with no games as gaps', async () => {
  const row = { ...sample.rows[0], plans: { 'My deck': 'changed' }, trend: [2, 0, 6] };
  const data = { ...sample, rows: [row], weeks: [
    { first: '2026-10-27', last: '2026-11-02', games: 5 },
    { first: '2026-11-03', last: '2026-11-09', games: 0 },
    { first: '2026-11-10', last: '2026-11-16', games: 8 },
  ] };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => data }));
  const user = userEvent.setup();
  render(<PersonalMeta filters={{}} onUnnamed={vi.fn()} />);
  expect(await screen.findByText('Rising')).toBeVisible();
  const table = screen.getByRole('table');
  const href = '#/matchup/Orzhov%20Lifegain?deck=My+deck&format=Ladder&since=2026-11-03&until=2026-12-02';
  expect(within(table).getByRole('link', { name: 'My deck' })).toHaveAttribute('href', href);
  expect(within(table).queryByRole('img', { name: /Field share over time/ })).toBeNull();
  expect(table.querySelector('.meta-track i')).toHaveStyle({ width: '100%' });
  const highlight = screen.getByText('Rising').closest('a')!;
  expect(within(highlight).getByRole('img', { name: /No games/ }).querySelectorAll('[data-empty=true]')).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: /Bo3 sideboard plans/ }));
  expect(screen.getByRole('link', { name: /List changed/ })).toHaveAttribute('href', href + '&tab=sideboard');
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
  expect(await screen.findByText('Rising · Trouble matchup')).toBeVisible();
  expect(screen.getByText('New')).toBeVisible();
  expect(screen.getByText('Disappeared')).toBeVisible();
  expect(screen.getByText('Falling').closest('a')?.hash).toContain('since=2026-10-04');
});
