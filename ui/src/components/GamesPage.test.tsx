import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchAllGames, type AllGamesRow } from '../api';
import { GamesPage } from './GamesPage';

import { deleteGames, previewGameDelete } from '../deleteApi';

vi.mock('../api', () => ({ fetchAllGames: vi.fn() }));
vi.mock('../deleteApi', () => ({ previewGameDelete: vi.fn(), deleteGames: vi.fn() }));
// The real dialog, wrapped to see the rows the page hands it.
const selectedReportRows = vi.hoisted(() => [] as string[][]);
vi.mock('../gamesReport/SelectedGamesReportDialog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../gamesReport/SelectedGamesReportDialog')>();
  return {
    ...actual,
    SelectedGamesReportDialog: (props: Parameters<typeof actual.SelectedGamesReportDialog>[0]) => {
      selectedReportRows.push(props.rows.map((row) => row.game_id));
      return <actual.SelectedGamesReportDialog {...props} />;
    },
  };
});

beforeEach(() => {
  sessionStorage.clear();
  selectedReportRows.length = 0;
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } },
    close: { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open'); } },
  });
  vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('offers direct page navigation for All Games and resets on format changes', async () => {
  const user = userEvent.setup();
  const games: AllGamesRow[] = Array.from({ length: 240 }, (_, index) => ({
    game_id: `game-${index}`,
    started_at: new Date(Date.UTC(2026, 8, 1, 0, index)).toISOString(),
    deck_name: `Deck ${index}`,
    format_label: index < 60 ? 'Historic Best-of-1' : 'Standard Best-of-1',
    outcome: 'win',
    mulligans: 0,
    duration_seconds: 300,
    total_turns: 10,
    cards_seen: 15,
    lands_seen: 6,
    land_seen_pct: 40,
    flood_reasons: [],
    is_flood: false,
  }));
  vi.mocked(fetchAllGames).mockResolvedValue({ games, total: games.length });
  const { rerender } = render(<GamesPage filters={{}} />);
  const pagination = await screen.findByRole('navigation', { name: 'All games pagination' });
  const table = screen.getByRole('table', { name: 'All games' });
  await user.click(within(pagination).getByRole('button', { name: 'Page 4' }));
  expect(within(pagination).getByText('Showing 91-120 of 240')).toBeInTheDocument();
  expect(within(table).getByText('Deck 149')).toBeInTheDocument();
  await user.click(within(pagination).getByRole('button', { name: 'Last page' }));
  expect(within(table).getByText('Deck 0')).toBeInTheDocument();
  expect(within(pagination).getByRole('button', { name: 'Page 8' })).toHaveAttribute('aria-current', 'page');

  await user.click(screen.getByRole('button', { name: 'Historic' }));
  expect(within(pagination).getByText('Page 1 of 2')).toBeInTheDocument();
  expect(within(pagination).getByText('Showing 1-30 of 60')).toBeInTheDocument();
  expect(within(table).getByText('Deck 59')).toBeInTheDocument();
  expect(within(pagination).getByRole('spinbutton', { name: 'Go to page' })).toHaveValue(1);
  await user.click(within(pagination).getByRole('button', { name: 'Page 2' }));
  rerender(<GamesPage filters={{ days: 30 }} />);
  expect(within(pagination).getByText('Page 1 of 2')).toBeInTheDocument();
});

function game(id: string, extra: Partial<AllGamesRow> = {}): AllGamesRow {
  return {
    game_id: id,
    started_at: '2026-11-01T18:00:00',
    deck_name: 'Golgari Midrange',
    format_label: 'Standard Best-of-1',
    outcome: 'win',
    mulligans: 0,
    duration_seconds: 300,
    total_turns: 10,
    cards_seen: 15,
    lands_seen: 6,
    land_seen_pct: 40,
    flood_reasons: [],
    is_flood: false,
    ...extra,
  };
}

it('ticks a Best-of-3 whole from its match row in edit mode and deletes after the confirmation', async () => {
  const user = userEvent.setup();
  const games = [
    game('g1', { match_id: 'm1', best_of: 3, game_number: 1, format_label: 'Standard Best-of-3', started_at: '2026-11-01T18:00:00' }),
    game('g2', { match_id: 'm1', best_of: 3, game_number: 2, format_label: 'Standard Best-of-3', started_at: '2026-11-01T18:20:00' }),
    game('solo', { match_id: 'm2', started_at: '2026-11-02T18:00:00' }),
  ];
  vi.mocked(fetchAllGames).mockResolvedValue({ games, total: games.length });
  vi.mocked(previewGameDelete).mockResolvedValue({
    ready: true,
    games: [
      { game_id: 'g2', match_id: 'm1', game_number: 2, started_at: '2026-11-01T18:20:00', outcome: 'win', format_label: 'Standard Best-of-3', best_of: 3, deck_name: 'Golgari Midrange', opponent_deck: 'Izzet Prowess', selected: true },
      { game_id: 'g1', match_id: 'm1', game_number: 1, started_at: '2026-11-01T18:00:00', outcome: 'win', format_label: 'Standard Best-of-3', best_of: 3, deck_name: 'Golgari Midrange', opponent_deck: 'Izzet Prowess', selected: false },
    ],
    game_count: 2,
    asked: 1,
    added: 1,
    matches: 1,
    bo3_matches: 1,
    notes: 1,
    reasons: 0,
    bookmarks: 0,
    ai_answers: 0,
    blocked: null,
  });
  vi.mocked(deleteGames).mockResolvedValue({
    ok: true,
    deleted: { games: 2, matches: 1, sessions: 1 },
    backup: { name: 'tracker-pre-delete.tappsbackup', path: '/b/tracker-pre-delete.tappsbackup' },
  });
  vi.mocked(fetchAllGames).mockClear();
  render(<GamesPage filters={{}} onFiltersChange={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const toolbar = screen.getByRole('toolbar', { name: 'Selected games' });
  expect(within(toolbar).getByText(/Tick the games to report or delete/)).toBeInTheDocument();
  // No filter row while editing.
  expect(screen.queryByRole('group', { name: 'Dashboard filters' })).not.toBeInTheDocument();

  // The match is one row with one box; the Bo1 game has its own.
  const boxes = screen.getAllByRole('checkbox');
  expect(boxes).toHaveLength(2);
  await user.click(screen.getByRole('checkbox', { name: /Best-of-3 match of .*18:00|Best-of-3 match of .*6:00/ }));
  expect(within(toolbar).getByText('2 games selected')).toBeInTheDocument();
  expect(within(toolbar).getByText('Includes 1 Best-of-3 match')).toBeInTheDocument();
  expect(screen.getAllByRole('checkbox').filter((box) => (box as HTMLInputElement).checked)).toHaveLength(1);

  await user.click(within(toolbar).getByRole('button', { name: 'Delete 2 games' }));
  const dialog = await screen.findByRole('dialog', { name: 'Delete 2 games?' });
  // Every game of the ticked match goes to the tracker (which would add any it lacks).
  expect([...vi.mocked(previewGameDelete).mock.calls[0][0]].sort()).toEqual(['g1', 'g2']);
  expect(within(dialog).getByText(/A Best-of-3 match is deleted whole, so 1 more game of that match is included/)).toBeInTheDocument();
  expect(within(dialog).getByText(/Also deleted: your notes on 1 game\./)).toBeInTheDocument();
  expect(within(dialog).getByText(/A backup of the tracker/)).toBeInTheDocument();
  expect(within(dialog).getAllByRole('listitem')).toHaveLength(2);
  expect(deleteGames).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole('button', { name: 'Delete 2 games' }));
  await waitFor(() => expect(deleteGames).toHaveBeenCalledTimes(1));
  expect(await screen.findByText(/Deleted 2 games. A backup was saved first: tracker-pre-delete.tappsbackup/)).toBeInTheDocument();
  // Back out of edit mode, and the list is read again.
  expect(screen.queryByRole('toolbar', { name: 'Selected games' })).not.toBeInTheDocument();
  await waitFor(() => expect(fetchAllGames).toHaveBeenCalledTimes(2));
});

it('leaves edit mode with Esc and keeps the delete off while a game is being played', async () => {
  const user = userEvent.setup();
  const games = [game('solo')];
  vi.mocked(fetchAllGames).mockResolvedValue({ games, total: 1 });
  vi.mocked(previewGameDelete).mockResolvedValue({
    ready: true,
    games: [{ game_id: 'solo', match_id: null, game_number: null, started_at: null, outcome: null, format_label: 'Standard', best_of: 1, deck_name: 'Golgari Midrange', opponent_deck: null, selected: true }],
    game_count: 1, asked: 1, added: 0, matches: 1, bo3_matches: 0, notes: 0, reasons: 0, bookmarks: 0, ai_answers: 0,
    blocked: 'This game is being played right now. Delete it once it has ended.',
  });
  render(<GamesPage filters={{}} onFiltersChange={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  await user.click(screen.getByRole('button', { name: 'Select all on this page' }));
  await user.click(screen.getByRole('button', { name: 'Delete 1 game' }));
  const dialog = await screen.findByRole('dialog', { name: 'Delete 1 game?' });
  expect(await within(dialog).findByText(/being played right now/)).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Delete 1 game' })).toBeDisabled();
  // Esc closes the dialog first, then a second Esc leaves edit mode.
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('toolbar', { name: 'Selected games' })).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('toolbar', { name: 'Selected games' })).not.toBeInTheDocument();
  expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
});

it('keeps Edit and both reports in the row right above the table, and opens the Games Report on the games in view', async () => {
  const user = userEvent.setup();
  const games: AllGamesRow[] = Array.from({ length: 12 }, (_, index) => ({
    game_id: `game-${index}`,
    started_at: new Date(Date.UTC(2026, 8, 1 + index, 18, 0)).toISOString(),
    deck_name: index % 2 ? 'Simic Ramp' : 'Boros Mice',
    format_label: index < 4 ? 'Historic Best-of-1' : 'Standard Best-of-1',
    outcome: index % 3 ? 'win' : 'loss',
    mulligans: 0,
    duration_seconds: 300,
    total_turns: 10,
    cards_seen: 15,
    lands_seen: 6,
    land_seen_pct: 40,
    flood_reasons: [],
    is_flood: false,
  }));
  vi.mocked(fetchAllGames).mockResolvedValue({ games, total: games.length });
  const { container } = render(<GamesPage filters={{ days: 30 }} onFiltersChange={() => {}} />);
  await screen.findByRole('table', { name: 'All games' });
  const actions = container.querySelector('.list-toolbar-actions') as HTMLElement;
  expect(within(actions).getAllByRole('button').map((button) => button.textContent)).toEqual(['Edit', 'Deck Report', 'Games Report']);
  // Not in the filter row any more.
  const filters = screen.getByRole('group', { name: 'Dashboard filters' });
  expect(within(filters).queryByRole('button', { name: 'Deck Report' })).toBeNull();
  // The report covers what the table shows: the Standard pill leaves 8 of the 12.
  await user.click(screen.getByRole('button', { name: 'Standard' }));
  const asked = vi.mocked(fetchAllGames).mock.calls.length;
  await user.click(within(actions).getByRole('button', { name: 'Games Report' }));
  const dialog = await screen.findByRole('dialog', { name: 'Games Report' });
  expect(within(dialog).getByText(/^8 games in view: All decks · Last 30 days · Standard/)).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  // On the page's own period the report asked for nothing more.
  expect(vi.mocked(fetchAllGames).mock.calls.length).toBe(asked);
});

it('reads another period for the Games Report with the page filters, then filters it as the table does', async () => {
  const user = userEvent.setup();
  const game = (index: number, format: string, colors: string): AllGamesRow => ({
    game_id: `game-${index}`,
    started_at: new Date(Date.UTC(2026, 8, 1 + index, 18, 0)).toISOString(),
    deck_name: 'Boros Mice',
    format_label: format,
    outcome: 'win',
    mulligans: 0,
    duration_seconds: 300,
    total_turns: 10,
    cards_seen: 15,
    lands_seen: 6,
    land_seen_pct: 40,
    flood_reasons: [],
    is_flood: false,
    opp_colors: colors,
  });
  const pageGames = [game(1, 'Standard Best-of-1', 'UB'), game(2, 'Standard Best-of-1', 'R')];
  const longer = [...pageGames, game(3, 'Standard Best-of-1', 'UB'), game(4, 'Historic Best-of-1', 'UB'), game(5, 'Standard Best-of-1', 'UB')];
  vi.mocked(fetchAllGames).mockImplementation(async (filters = {}) => {
    const games = filters.days === 90 ? longer : pageGames;
    return { games, total: games.length };
  });
  const { container } = render(<GamesPage filters={{ days: 30, deck: 'Boros Mice', colors: 'UB', quick: 'standard' }} onFiltersChange={() => {}} />);
  await screen.findByRole('table', { name: 'All games' });
  const actions = container.querySelector('.list-toolbar-actions') as HTMLElement;
  await user.click(within(actions).getByRole('button', { name: 'Games Report' }));
  const dialog = await screen.findByRole('dialog', { name: 'Games Report' });
  expect(within(dialog).getByText(/^1 game in view: Boros Mice · Last 30 days · Standard · vs Dimir/)).toBeInTheDocument();
  await user.click(within(within(dialog).getByRole('group', { name: 'Period' })).getByRole('button', { name: '90 days' }));
  expect(await within(dialog).findByText(/^3 games: Boros Mice · Last 90 days · Standard · vs Dimir/)).toBeInTheDocument();
  expect(vi.mocked(fetchAllGames).mock.calls.at(-1)![0]).toMatchObject({ days: 90, deck: 'Boros Mice' });
});

it('filters by your deck\'s colors and the opponent\'s from the filter row, both kept in the address', async () => {
  const user = userEvent.setup();
  const base = {
    format_label: 'Standard Best-of-1',
    outcome: 'win',
    mulligans: 0,
    duration_seconds: 300,
    total_turns: 10,
    cards_seen: 15,
    lands_seen: 6,
    land_seen_pct: 40,
    flood_reasons: [],
    is_flood: false,
  };
  const games: AllGamesRow[] = [
    { ...base, game_id: 'g1', started_at: '2026-09-01T18:00:00', deck_name: 'Golgari Food', deck_colors: 'BG', opp_colors: 'UR' },
    { ...base, game_id: 'g2', started_at: '2026-09-02T18:00:00', deck_name: 'Golgari Food', deck_colors: 'BG', opp_colors: 'W' },
    { ...base, game_id: 'g3', started_at: '2026-09-03T18:00:00', deck_name: 'Boros Mice', deck_colors: 'RW', opp_colors: 'UR' },
  ];
  vi.mocked(fetchAllGames).mockResolvedValue({ games, total: games.length });
  const changes: unknown[] = [];
  const view = render(<GamesPage filters={{}} onFiltersChange={(next) => changes.push(next)} />);
  const table = await screen.findByRole('table', { name: 'All games' });
  const filters = screen.getByRole('group', { name: 'Dashboard filters' });
  await user.click(within(filters).getByRole('button', { name: 'Your colors: Any colors' }));
  expect(
    within(screen.getByRole('listbox', { name: 'Your colors' })).getAllByRole('option').map((option) => option.getAttribute('aria-label') ?? option.textContent),
  ).toEqual(['Any colors', 'Golgari, 2 games', 'Boros, 1 game']);
  await user.click(within(screen.getByRole('listbox', { name: 'Your colors' })).getByRole('option', { name: 'Golgari, 2 games' }));
  expect(changes.at(-1)).toEqual({ deckColors: 'BG' });
  await user.click(within(filters).getByRole('button', { name: 'Their colors: Any colors' }));
  await user.click(within(screen.getByRole('listbox', { name: 'Their colors' })).getByRole('option', { name: 'Izzet, 2 games' }));
  expect(changes.at(-1)).toEqual({ colors: 'UR' });
  // Both picked: the one Golgari game against Izzet.
  view.rerender(<GamesPage filters={{ deckColors: 'BG', colors: 'UR' }} onFiltersChange={(next) => changes.push(next)} />);
  await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(1 + 1));
  expect(within(filters).getByRole('button', { name: 'Your colors: Golgari' })).toBeInTheDocument();
  expect(within(filters).getByRole('button', { name: 'Their colors: Izzet' })).toBeInTheDocument();
  // The old "Showing games vs" line is gone: the picker shows it.
  expect(screen.queryByText('Showing games vs')).toBeNull();
});

it('makes a Games Report of the ticked games from the selection bar, a ticked match with every loaded game of it', async () => {
  const user = userEvent.setup();
  const games = [
    game('g2', { match_id: 'm1', best_of: 3, game_number: 2, format_label: 'Standard Best-of-3', started_at: '2026-11-01T18:20:00', opp_colors: 'R' }),
    game('g1', { match_id: 'm1', best_of: 3, game_number: 1, format_label: 'Standard Best-of-3', started_at: '2026-11-01T18:00:00', opp_colors: 'UR' }),
    game('solo', { match_id: 'm2', deck_name: 'Boros Mice', started_at: '2026-11-02T18:00:00', opp_colors: 'UR' }),
    game('other', { match_id: 'm3', started_at: '2026-11-03T18:00:00', opp_colors: 'UR' }),
  ];
  vi.mocked(fetchAllGames).mockResolvedValue({ games, total: games.length });
  // The opponent-color filter hides g2; it still goes with its match.
  render(<GamesPage filters={{ colors: 'UR' }} onFiltersChange={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const toolbar = screen.getByRole('toolbar', { name: 'Selected games' });
  // Nothing ticked: no report button in the bar.
  expect(within(toolbar).queryByRole('button', { name: 'Games Report' })).toBeNull();

  await user.click(screen.getByRole('checkbox', { name: /Best-of-3 match of/ }));
  await user.click(screen.getByRole('checkbox', { name: /Select the Boros Mice game of/ }));
  expect(within(toolbar).getByText('3 games selected')).toBeInTheDocument();
  // Right before the red Delete.
  const actions = within(toolbar).getAllByRole('button').map((button) => button.textContent);
  expect(actions.slice(-3)).toEqual(['Games Report', 'Delete 3 games', 'Done']);
  const report = within(toolbar).getByRole('button', { name: 'Games Report' });
  expect(report).toHaveClass('deck-export-button', 'deck-report-button');

  await user.click(report);
  const dialog = await screen.findByRole('dialog', { name: 'Games Report' });
  expect(dialog.tagName).toBe('DIALOG');
  expect([...selectedReportRows.at(-1)!].sort()).toEqual(['g1', 'g2', 'solo']);

  // Esc belongs to the open dialog, not edit mode.
  await user.keyboard('{Escape}');
  expect(screen.getByRole('toolbar', { name: 'Selected games' })).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
  expect(screen.queryByRole('dialog', { name: 'Games Report' })).toBeNull();
  // Focus back on the button, the selection kept.
  expect(within(toolbar).getByRole('button', { name: 'Games Report' })).toHaveFocus();
  expect(within(toolbar).getByText('3 games selected')).toBeInTheDocument();
});

it('shows the Overview queue and clears it without changing the selected dates or deck', async () => {
  const user = userEvent.setup();
  const queue = 'Standard Best-of-1 (Unranked)';
  const games = [
    game('casual', { format_label: queue }),
    game('ranked', { format_label: 'Standard Best-of-1 (Ranked)' }),
  ];
  vi.mocked(fetchAllGames).mockResolvedValue({ games, total: games.length });
  const change = vi.fn();
  const filters = { queue, deck: 'Golgari Midrange', since: '2026-11-01', until: '2026-11-02' };
  render(<GamesPage filters={filters} onFiltersChange={change} />);
  expect(await screen.findByText(/1 game in view/)).toBeVisible();
  const table = screen.getByRole('table', { name: 'All games' });
  expect(within(table).getAllByRole('row')).toHaveLength(2);
  await user.click(screen.getByRole('button', { name: 'Clear format filter, Standard BO1 · Casual' }));
  expect(change).toHaveBeenCalledWith({ ...filters, queue: undefined, format: undefined });
});
