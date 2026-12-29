import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchAllGames, type AllGamesRow } from '../api';
import { previewGameDelete } from '../deleteApi';
import { GamesPage } from './GamesPage';

// All Games shows a Best-of-3 match as one row, as Recent Games does. The
// Games Report is stubbed here to see what the page hands it: still one row
// a game.
vi.mock('../api', () => ({ fetchAllGames: vi.fn() }));
vi.mock('../deleteApi', () => ({ previewGameDelete: vi.fn(), deleteGames: vi.fn() }));
vi.mock('../gamesReport/GamesReportDialog', () => ({
  GamesReportDialog: ({ rows }: { rows: AllGamesRow[] }) => (
    <div data-testid="report-rows">{rows.map((row) => row.game_id).join(',')}</div>
  ),
}));

beforeEach(() => {
  sessionStorage.clear();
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

function bo3(id: string, match: string, number: number, extra: Partial<AllGamesRow> = {}): AllGamesRow {
  return game(id, { match_id: match, best_of: 3, game_number: number, format_label: 'Standard Best-of-3', ...extra });
}

/** The table's body rows, top rows and nested game rows alike. */
function bodyRows(table: HTMLElement): HTMLElement[] {
  return within(table).getAllByRole('row').slice(1);
}

it('shows a Best-of-3 as one row that opens to its games, with the match result', async () => {
  const user = userEvent.setup();
  const games = [
    // Newest first, as the tracker sends them. Won game 1, then left at the sideboard screen.
    bo3('g1', 'm1', 1, { started_at: '2026-11-02T18:00:00', match_wins: 1, match_losses: 0, match_result: 'loss', total_turns: 7 }),
    game('solo', { match_id: 'm2', started_at: '2026-11-01T18:00:00' }),
    bo3('h2', 'm3', 2, { started_at: '2026-10-30T18:30:00', outcome: 'win', match_wins: 2, match_losses: 0, total_turns: 9 }),
    bo3('h1', 'm3', 1, { started_at: '2026-10-30T18:00:00', outcome: 'win', match_wins: 2, match_losses: 0, total_turns: 11 }),
  ];
  vi.mocked(fetchAllGames).mockResolvedValue({ games, total: games.length });
  render(<GamesPage filters={{}} onFiltersChange={() => {}} />);
  const table = await screen.findByRole('table', { name: 'All games' });
  // The count above the table counts games, not rows.
  const heading = screen.getByText(/Every tracked game \(4 total\)/).closest('.section-heading');
  expect(heading).toContainElement(screen.getByRole('button', { name: 'Collapse section' }));
  expect(bodyRows(table)).toHaveLength(3);
  const [early, , won] = bodyRows(table);
  expect(within(early).getByText('Std. BO3 · 1 game')).toBeInTheDocument();
  expect(within(early).getByText('Loss')).toBeInTheDocument();
  expect(within(won).getByText('Std. BO3 · 2 games')).toBeInTheDocument();
  expect(within(won).getByText('Win 2–0')).toBeVisible();
  // The match's turns are its games' together.
  expect(within(won).getByText('20')).toBeInTheDocument();

  await user.click(within(won).getByRole('button', { name: 'Show match games' }));
  expect(within(won).getByRole('button', { name: 'Hide match games' })).toHaveAttribute('aria-expanded', 'true');
  expect(within(table).getByText(/^Match record:/)).toBeInTheDocument();
  const labels = within(table).getAllByText(/^Game \d$/).map((label) => label.textContent);
  expect(labels).toEqual(['Game 1', 'Game 2']);

  await user.click(within(early).getByRole('button', { name: 'Show match games' }));
  expect(within(table).getByText(/Match lost: it ended early\./)).toBeInTheDocument();
  expect(within(table).getByText(/^Game score:/)).toBeInTheDocument();
});

it('pages and sorts a match as one row, by its totals', async () => {
  const user = userEvent.setup();
  // 40 Bo3 matches of two games (80 games) and one Bo1 game: 41 rows, two pages.
  const games: AllGamesRow[] = [];
  for (let index = 0; index < 40; index += 1) {
    const day = new Date(Date.UTC(2026, 8, 1, 0, index * 2)).toISOString();
    const later = new Date(Date.UTC(2026, 8, 1, 0, index * 2 + 1)).toISOString();
    games.push(
      bo3(`m${index}-2`, `m${index}`, 2, { started_at: later, deck_name: `Deck ${index}`, total_turns: 9 }),
      bo3(`m${index}-1`, `m${index}`, 1, { started_at: day, deck_name: `Deck ${index}`, total_turns: 9 }),
    );
  }
  games.push(game('solo', { started_at: '2026-08-01T18:00:00', deck_name: 'Lone Deck', total_turns: 12 }));
  vi.mocked(fetchAllGames).mockResolvedValue({ games, total: games.length });
  render(<GamesPage filters={{}} onFiltersChange={() => {}} />);
  const pagination = await screen.findByRole('navigation', { name: 'All games pagination' });
  expect(within(pagination).getByText('Showing 1-30 of 41')).toBeInTheDocument();
  const table = screen.getByRole('table', { name: 'All games' });
  expect(bodyRows(table)).toHaveLength(30);

  // Turns, fewest first: the Bo1 game's 12 before every match's 18 (9 + 9), never a 9.
  await user.click(within(table).getByRole('button', { name: /Turns/ }));
  expect(within(bodyRows(table)[0]).getByText('Lone Deck')).toBeInTheDocument();
  expect(within(bodyRows(table)[1]).getByText('18')).toBeInTheDocument();
});

it('ticks a whole match from its row in edit mode, never one game of it, and asks to delete every game', async () => {
  const user = userEvent.setup();
  const games = [
    bo3('g2', 'm1', 2, { started_at: '2026-11-01T18:20:00', match_wins: 2, match_losses: 0 }),
    bo3('g1', 'm1', 1, { started_at: '2026-11-01T18:00:00', match_wins: 2, match_losses: 0 }),
    game('solo', { match_id: 'm2', started_at: '2026-10-31T18:00:00' }),
  ];
  vi.mocked(fetchAllGames).mockResolvedValue({ games, total: games.length });
  vi.mocked(previewGameDelete).mockResolvedValue({
    ready: true,
    games: [
      { game_id: 'g2', match_id: 'm1', game_number: 2, started_at: '2026-11-01T18:20:00', outcome: 'win', format_label: 'Standard Best-of-3', best_of: 3, deck_name: 'Golgari Midrange', opponent_deck: 'Izzet Prowess', selected: true },
      { game_id: 'g1', match_id: 'm1', game_number: 1, started_at: '2026-11-01T18:00:00', outcome: 'win', format_label: 'Standard Best-of-3', best_of: 3, deck_name: 'Golgari Midrange', opponent_deck: 'Izzet Prowess', selected: true },
    ],
    game_count: 2, asked: 2, added: 0, matches: 1, bo3_matches: 1, notes: 0, reasons: 0, bookmarks: 0, ai_answers: 0,
    blocked: null,
  });
  render(<GamesPage filters={{}} onFiltersChange={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  const table = screen.getByRole('table', { name: 'All games' });
  // Open the match (its score line, then its two games): its games have no box of their own.
  await user.click(within(table).getByRole('button', { name: 'Show match games' }));
  expect(bodyRows(table)).toHaveLength(5);
  expect(within(table).getAllByRole('checkbox')).toHaveLength(2);
  const toolbar = screen.getByRole('toolbar', { name: 'Selected games' });
  expect(within(toolbar).getByText(/A Best-of-3 match is one row and is taken whole, never one game of it/)).toBeInTheDocument();

  await user.click(within(table).getByRole('checkbox', { name: /Best-of-3 match of .*every game of it/ }));
  expect(within(toolbar).getByText('2 games selected')).toBeInTheDocument();
  expect(within(toolbar).getByText('Includes 1 Best-of-3 match')).toBeInTheDocument();
  // The match's games read as ticked with it.
  expect(bodyRows(table).filter((row) => row.classList.contains('table-row-selected'))).toHaveLength(4);

  await user.click(within(toolbar).getByRole('button', { name: 'Delete 2 games' }));
  await screen.findByRole('dialog', { name: 'Delete 2 games?' });
  // Every game of the match goes in the request.
  expect([...vi.mocked(previewGameDelete).mock.calls[0][0]].sort()).toEqual(['g1', 'g2']);

  // Unticking the match unticks every game of it.
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await user.click(within(table).getByRole('checkbox', { name: /Best-of-3 match of/ }));
  expect(within(toolbar).getByText(/Tick the games to report or delete/)).toBeInTheDocument();
});

it('counts a match game the filters hide, which goes with its match', async () => {
  const user = userEvent.setup();
  const games = [
    bo3('g2', 'm1', 2, { started_at: '2026-11-01T18:20:00', opp_colors: 'R' }),
    bo3('g1', 'm1', 1, { started_at: '2026-11-01T18:00:00', opp_colors: 'UR' }),
  ];
  vi.mocked(fetchAllGames).mockResolvedValue({ games, total: games.length });
  render(<GamesPage filters={{ colors: 'UR' }} onFiltersChange={() => {}} />);
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  await user.click(screen.getByRole('checkbox', { name: /Best-of-3 match of/ }));
  const toolbar = screen.getByRole('toolbar', { name: 'Selected games' });
  expect(within(toolbar).getByText('2 games selected')).toBeInTheDocument();
  expect(within(toolbar).getByText('Includes 1 Best-of-3 match, and 1 game of it the filters hide')).toBeInTheDocument();
});

it('still hands the Games Report one row a game', async () => {
  const user = userEvent.setup();
  const games = [
    bo3('g2', 'm1', 2, { started_at: '2026-11-01T18:20:00' }),
    bo3('g1', 'm1', 1, { started_at: '2026-11-01T18:00:00' }),
    game('solo', { match_id: 'm2', started_at: '2026-10-31T18:00:00' }),
  ];
  vi.mocked(fetchAllGames).mockResolvedValue({ games, total: games.length });
  render(<GamesPage filters={{}} onFiltersChange={() => {}} />);
  const table = await screen.findByRole('table', { name: 'All games' });
  expect(bodyRows(table)).toHaveLength(2);
  await user.click(screen.getByRole('button', { name: 'Games Report' }));
  await waitFor(() => expect(screen.getByTestId('report-rows')).toHaveTextContent('g2,g1,solo'));
});
