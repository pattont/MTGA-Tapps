import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReplayListPage } from './ReplayListPage';

function row(index: number, overrides: Record<string, unknown> = {}) {
  const minute = String(index).padStart(2, '0');
  return {
    game_id: `game-${index}`,
    match_id: `match-${index}`,
    game_number: 1,
    started_at: `2026-06-05T10:${minute}:00`,
    deck_name: index % 2 === 0 ? 'Boros Mouse' : 'Dimir Control',
    format_label: 'Standard Best-of-1',
    best_of: 1,
    outcome: index % 3 === 0 ? 'loss' : 'win',
    mulligans: 0,
    duration_seconds: 300 + index,
    total_turns: 8,
    flood_reasons: [],
    is_flood: false,
    opp_colors: 'R',
    opponent_name: `Rival${index}`,
    cards_seen: 15,
    lands_seen: 6,
    land_seen_pct: 40,
    replay: { state: 'reconstructed', reason: null },
    ...overrides,
  };
}

function stubGames(games: Array<Record<string, unknown>>) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ games, total: games.length }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function bodyRows() {
  const table = screen.getByRole('table', { name: 'Games to replay' });
  return within(table).getAllByRole('row').slice(1);
}

describe('ReplayListPage', () => {
  beforeEach(() => {
    sessionStorage.clear();
    window.location.hash = '#/replay';
    window.scrollTo = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.location.hash = '';
  });

  it('lists games newest first with result, state badge and replay link', async () => {
    const fetchMock = stubGames([
      row(1, { replay: { state: 'recorded', reason: null } }),
      row(2, { replay: { state: 'unavailable', reason: 'no events' } }),
      row(3),
    ]);
    render(<ReplayListPage />);

    expect(await screen.findByRole('table', { name: 'Games to replay' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/games', expect.anything());
    const rows = bodyRows();
    expect(rows.map((tr) => tr.getAttribute('data-game-id'))).toEqual(['game-3', 'game-2', 'game-1']);
    expect(within(rows[0]).getByText('Reconstructed')).toHaveClass('replay-state-reconstructed');
    expect(within(rows[1]).getByText('Unavailable')).toHaveAttribute('title', 'Replay unavailable: no events');
    expect(within(rows[1]).getByRole('button', { name: /^Watch replay: Boros Mouse vs Rival2/ })).toBeDisabled();
    expect(within(rows[2]).getByText('Recorded')).toHaveClass('replay-state-recorded');
    expect(within(rows[2]).getByRole('link', { name: /^Watch replay: Dimir Control vs Rival1, / })).toHaveAttribute(
      'href',
      '#/replay/game-1?return=%23%2Freplay',
    );
    expect(within(rows[0]).getByText('Loss')).toBeInTheDocument();
  });

  it('shows each side\'s colors in a column of their own, the opponent\'s before their name', async () => {
    stubGames([row(1, { deck_colors: 'WR' }), row(2, { opponent_name: null, opp_colors: '' })]);
    render(<ReplayListPage />);
    await screen.findByRole('table', { name: 'Games to replay' });
    const table = screen.getByRole('table', { name: 'Games to replay' });
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((th) => th.textContent?.replace(/[↑↓↕]/g, ''));
    expect(headers.slice(headers.indexOf('Deck'), headers.indexOf('Deck') + 4)).toEqual(['Deck', 'Colors', 'Opp', 'Opponent']);
    const [second, first] = bodyRows();
    const cells = within(first).getAllByRole('cell');
    const at = (name: string) => cells[headers.indexOf(name)];
    expect(at('Colors').querySelector('.color-pips')).toHaveAttribute('aria-label', 'Colors: W, R');
    expect(at('Opp').querySelector('.color-pips')).toHaveAttribute('aria-label', 'Colors: R');
    expect(at('Opponent')).toHaveTextContent('Rival1');
    expect(at('Opponent').querySelector('.color-pips')).toBeNull();
    expect(within(second).getByText('Opponent')).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Turns' })).toHaveClass('replay-col-turns');
  });

  it('filters by result and by each side\'s colors, with the record of what is listed', async () => {
    stubGames([
      row(1, { deck_colors: 'BG', opp_colors: 'UR', outcome: 'win' }),
      row(2, { deck_colors: 'BG', opp_colors: 'UR', outcome: 'loss' }),
      row(3, { deck_colors: 'BG', opp_colors: 'W', outcome: 'win' }),
      row(4, { deck_colors: 'R', opp_colors: 'UR', outcome: 'win', opponent_name: 'Quill' }),
    ]);
    render(<ReplayListPage />);
    await screen.findByRole('table', { name: 'Games to replay' });
    expect(screen.getByRole('status', { name: '4 games: 3 wins, 1 loss' })).toHaveTextContent('4 games · 3–1');
    // Result: All / Wins / Losses.
    const result = screen.getByRole('group', { name: 'Result' });
    expect(within(result).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(result).getByRole('button', { name: 'Losses' }));
    expect(bodyRows().map((tr) => tr.getAttribute('data-game-id'))).toEqual(['game-2']);
    fireEvent.click(within(result).getByRole('button', { name: 'Wins' }));
    expect(bodyRows()).toHaveLength(3);
    fireEvent.click(within(result).getByRole('button', { name: 'All' }));
    // The color pickers list the combinations on record, most games first, each with its mana symbols.
    fireEvent.click(screen.getByRole('button', { name: 'Your colors: Any colors' }));
    const mine = screen.getByRole('listbox', { name: 'Your colors' });
    expect(within(mine).getAllByRole('option').map((option) => option.textContent)).toEqual(['Any colors', 'Golgari3', 'Mono-Red1']);
    const golgari = within(mine).getByRole('option', { name: 'Golgari, 3 games' });
    expect(golgari.querySelector('.color-pips')).toHaveAttribute('aria-label', 'Colors: B, G');
    fireEvent.click(golgari);
    // The button shows the choice with its symbols, and the list has closed.
    const mineButton = screen.getByRole('button', { name: 'Your colors: Golgari' });
    expect(mineButton.querySelector('.color-pips')).not.toBeNull();
    expect(screen.queryByRole('listbox', { name: 'Your colors' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Their colors: Any colors' }));
    fireEvent.click(within(screen.getByRole('listbox', { name: 'Their colors' })).getByRole('option', { name: 'Izzet, 3 games' }));
    expect(bodyRows().map((tr) => tr.getAttribute('data-game-id'))).toEqual(['game-2', 'game-1']);
    expect(screen.getByRole('status', { name: '2 games: 1 win, 1 loss' })).toBeInTheDocument();
    // Esc closes an open list and goes back to its button.
    fireEvent.click(mineButton);
    fireEvent.keyDown(screen.getByRole('listbox', { name: 'Your colors' }), { key: 'Escape' });
    expect(screen.queryByRole('listbox', { name: 'Your colors' })).toBeNull();
    expect(mineButton).toHaveFocus();
    // The search box reads the opponent's name too; Clear puts everything back.
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search by deck or opponent' }), { target: { value: 'quill' } });
    expect(bodyRows().map((tr) => tr.getAttribute('data-game-id'))).toEqual(['game-4']);
  });

  it('keeps the filters for the tab, so coming back from a replay lands on the same list', async () => {
    stubGames([row(1, { outcome: 'win' }), row(2, { outcome: 'loss' })]);
    const first = render(<ReplayListPage />);
    await screen.findByRole('table', { name: 'Games to replay' });
    fireEvent.click(within(screen.getByRole('group', { name: 'Result' })).getByRole('button', { name: 'Losses' }));
    expect(bodyRows()).toHaveLength(1);
    first.unmount();
    render(<ReplayListPage />);
    await screen.findByRole('table', { name: 'Games to replay' });
    expect(within(screen.getByRole('group', { name: 'Result' })).getByRole('button', { name: 'Losses' })).toHaveAttribute('aria-pressed', 'true');
    expect(bodyRows().map((tr) => tr.getAttribute('data-game-id'))).toEqual(['game-2']);
  });

  it('labels each game of a Bo3 match', async () => {
    stubGames([
      row(1, { best_of: 3, game_number: 1, format_label: 'Standard Best-of-3' }),
      row(2, { best_of: 3, game_number: 2, format_label: 'Standard Best-of-3', match_id: 'match-1' }),
    ]);
    render(<ReplayListPage />);
    await screen.findByRole('table', { name: 'Games to replay' });
    expect(bodyRows()).toHaveLength(2);
    expect(screen.getByText(/Game 2$/)).toBeInTheDocument();
  });

  it('filters by deck text and format family', async () => {
    stubGames([
      row(1),
      row(2),
      row(4, { format_label: 'Historic Brawl', deck_name: 'Brawl Pile' }),
    ]);
    render(<ReplayListPage />);
    await screen.findByRole('table', { name: 'Games to replay' });
    expect(bodyRows()).toHaveLength(3);

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search by deck or opponent' }), { target: { value: 'dimir' } });
    expect(bodyRows().map((tr) => tr.getAttribute('data-game-id'))).toEqual(['game-1']);

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search by deck or opponent' }), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Brawl' }));
    expect(bodyRows().map((tr) => tr.getAttribute('data-game-id'))).toEqual(['game-4']);

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search by deck or opponent' }), { target: { value: 'nope' } });
    expect(screen.getByText('No games match these filters.')).toBeInTheDocument();
  });

  it('pages 25 at a time with numbered pages and a page jump', async () => {
    stubGames(Array.from({ length: 80 }, (_, index) => row(index)));
    render(<ReplayListPage />);
    await screen.findByRole('table', { name: 'Games to replay' });
    const pager = screen.getByRole('navigation', { name: 'Games to replay pagination' });
    const firstIds = () => bodyRows().map((tr) => tr.getAttribute('data-game-id'));
    expect(bodyRows()).toHaveLength(25);
    expect(within(pager).getByText('Showing 1-25 of 80')).toBeInTheDocument();
    expect(within(pager).getByText('Page 1 of 4')).toBeInTheDocument();
    const pageOne = firstIds();

    fireEvent.click(within(pager).getByRole('button', { name: 'Next page' }));
    expect(within(pager).getByText('Showing 26-50 of 80')).toBeInTheDocument();
    expect(firstIds()).not.toEqual(pageOne);

    fireEvent.click(within(pager).getByRole('button', { name: 'Last page' }));
    expect(bodyRows()).toHaveLength(5);
    expect(within(pager).getByRole('button', { name: 'Page 4' })).toHaveAttribute('aria-current', 'page');

    fireEvent.change(within(pager).getByLabelText('Go to page'), { target: { value: '2' } });
    fireEvent.click(within(pager).getByRole('button', { name: 'Go' }));
    expect(within(pager).getByText('Page 2 of 4')).toBeInTheDocument();

    // A filter change goes back to page one.
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search by deck or opponent' }), { target: { value: 'o' } });
    expect(firstIds()).toEqual(pageOne);
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('sorts by any column header, newest first by default, and back to page one', async () => {
    stubGames([
      row(1, { deck_name: 'Cyan Tempo', total_turns: 12, opponent_name: 'Bea', replay: { state: 'recorded', reason: null } }),
      row(2, { deck_name: 'Azure Control', total_turns: 6, opponent_name: 'Cal', replay: { state: 'unavailable', reason: 'x' } }),
      row(3, { deck_name: 'Boros Mouse', total_turns: 9, opponent_name: 'Abe' }),
      ...Array.from({ length: 30 }, (_, index) => row(10 + index, { deck_name: 'Zoo', total_turns: 20 })),
    ]);
    render(<ReplayListPage />);
    const table = await screen.findByRole('table', { name: 'Games to replay' });
    const ids = () => bodyRows().map((tr) => tr.getAttribute('data-game-id'));
    const header = (name: RegExp) => within(table).getByRole('button', { name });

    expect(within(table).getByRole('columnheader', { name: /^Date/ })).toHaveAttribute('aria-sort', 'descending');
    expect(ids()[0]).toBe('game-39');

    const pager = screen.getByRole('navigation', { name: 'Games to replay pagination' });
    fireEvent.click(within(pager).getByRole('button', { name: 'Next page' }));
    fireEvent.click(header(/^Deck/));
    expect(within(pager).getByText('Page 1 of 2')).toBeInTheDocument();
    expect(ids().slice(0, 3)).toEqual(['game-2', 'game-3', 'game-1']);
    expect(within(table).getByRole('columnheader', { name: /^Deck/ })).toHaveAttribute('aria-sort', 'ascending');

    fireEvent.click(header(/^Turns/));
    expect(ids().slice(0, 3)).toEqual(['game-2', 'game-3', 'game-1']);
    fireEvent.click(header(/^Turns/));
    // Ties (all the 20-turn games) keep newest first.
    expect(ids().slice(0, 2)).toEqual(['game-39', 'game-38']);

    fireEvent.click(header(/^Opponent/));
    expect(ids()[0]).toBe('game-3');

    fireEvent.click(header(/^Replay/));
    expect(ids()[0]).toBe('game-1');
    fireEvent.click(header(/^Replay/));
    expect(ids()[0]).toBe('game-2');

    // The watch column has no sort.
    const watchHeader = within(table).getByRole('columnheader', { name: 'Watch' });
    expect(within(watchHeader).queryByRole('button')).not.toBeInTheDocument();
    expect(watchHeader).not.toHaveAttribute('aria-sort');
  });

  it('hides the pager when everything fits on one page', async () => {
    stubGames(Array.from({ length: 10 }, (_, index) => row(index)));
    render(<ReplayListPage />);
    await screen.findByRole('table', { name: 'Games to replay' });
    expect(screen.queryByRole('navigation', { name: 'Games to replay pagination' })).not.toBeInTheDocument();
  });

  it('opens the replay when a row is clicked, but not for unavailable games', async () => {
    stubGames([row(1), row(2, { replay: { state: 'unavailable', reason: 'no events' } })]);
    render(<ReplayListPage />);
    await screen.findByRole('table', { name: 'Games to replay' });
    const [unavailable, available] = bodyRows();

    await act(async () => {
      fireEvent.click(within(unavailable).getByText('Boros Mouse'));
    });
    expect(window.location.hash).toBe('#/replay');

    await act(async () => {
      fireEvent.click(within(available).getByText('Dimir Control'));
    });
    expect(window.location.hash).toBe('#/replay/game-1?return=%23%2Freplay');
  });

  it('shows an empty state when there are no games', async () => {
    stubGames([]);
    render(<ReplayListPage />);
    expect(await screen.findByText(/No tracked games yet/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
