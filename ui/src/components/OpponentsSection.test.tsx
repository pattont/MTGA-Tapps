import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchupDeckInfo, MatchupRow, OpponentColorDeckRow, OpponentColorRow, SnapshotFilters } from '../api';
import { takeReturnSection } from '../returnSection';
import { gamesRouteHash, parseMatchupRoute } from '../routes';
import { PeopleMatchups } from './PeopleMatchups';
import { OpponentsSection, type OpponentsSectionProps } from './OpponentsSection';

const VIEW_KEY = 'tapps.overview.opponentsView';
const GROUPING_KEY = 'tapps.overview.opponentsGrouping';

function row(opponentDeck: string | null, deckName: string, wins: number, losses: number, games = wins + losses): MatchupRow {
  return {
    deck_name: deckName,
    opponent_deck: opponentDeck,
    games,
    wins,
    losses,
    win_rate: wins + losses ? (100 * wins) / (wins + losses) : null,
    g1_wins: 0,
    g1_losses: 0,
    later_wins: 0,
    later_losses: 0,
  };
}

const MATCHUPS: MatchupRow[] = [
  row('Lifegain', 'Boros Mouse', 6, 4),
  row('Lifegain', 'Golgari Annex', 1, 3),
  row('Mono-Red Aggro', 'Boros Mouse', 8, 1),
  row('Dimir Control', 'Golgari Annex', 2, 6),
  row(null, 'Boros Mouse', 10, 10),
];

const DECK_INFO: MatchupDeckInfo[] = [
  { opponent_deck: 'Lifegain', colors: 'W', source: 'list' },
  { opponent_deck: 'Mono-Red Aggro', colors: 'R', source: 'rule' },
  { opponent_deck: 'Dimir Control', colors: 'UB', source: 'ai' },
];

const COLORS: OpponentColorRow[] = [
  { color_label: 'Azorius', colors: 'WU', games: 5, wins: 3, losses: 2, win_rate: 60, pct_of_games: 62.5 },
  { color_label: 'Mono-Red', colors: 'R', games: 3, wins: 1, losses: 2, win_rate: 33.3, pct_of_games: 37.5 },
];

const COLOR_DECKS: OpponentColorDeckRow[] = [
  { color_label: 'Azorius', colors: 'WU', deck_name: 'Boros Mouse', games: 5, wins: 3, losses: 2 },
  { color_label: 'Mono-Red', colors: 'R', deck_name: 'Golgari Annex', games: 3, wins: 1, losses: 2 },
];

const FILTERS: SnapshotFilters = { days: 30 };

function props(overrides: Partial<OpponentsSectionProps> = {}): OpponentsSectionProps {
  return {
    matchups: MATCHUPS,
    matchupDecks: DECK_INFO,
    opponentColors: COLORS,
    opponentColorDecks: COLOR_DECKS,
    people: <p>Most-faced people table</p>,
    filters: FILTERS,
    ...overrides,
  };
}

function stubStorage(stored: string | null, { throws = false, grouping = null as string | null } = {}) {
  const storage = {
    getItem: vi.fn((key: string) => {
      if (throws) {
        throw new Error('blocked');
      }
      return key === VIEW_KEY ? stored : key === GROUPING_KEY ? grouping : null;
    }),
    setItem: vi.fn(() => {
      if (throws) {
        throw new Error('blocked');
      }
    }),
  };
  vi.stubGlobal('localStorage', storage);
  return storage;
}

function viewButton(name: string) {
  return within(screen.getByRole('group', { name: 'Matchups view' })).getByRole('button', { name });
}

describe('OpponentsSection', () => {
  beforeEach(() => {
    stubStorage(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
    window.history.replaceState(null, '', '#');
  });

  it('shows the Most faced, Best matchup and Toughest matchup tiles', () => {
    render(<OpponentsSection {...props()} />);

    const mostFaced = screen.getByRole('link', { name: /^Most faced/ });
    expect(mostFaced).toHaveTextContent('Lifegain');
    expect(mostFaced).toHaveTextContent('50%');
    expect(mostFaced).toHaveTextContent('7–7 in 14 games');
    expect(within(mostFaced).getByRole('img', { name: 'Colors: W' })).toBeInTheDocument();

    expect(mostFaced).toHaveAccessibleName('Most faced: Lifegain, 50% win rate, 7–7 in 14 games');

    const best = screen.getByRole('link', { name: /^Best matchup/ });
    expect(best).toHaveTextContent('Mono-Red Aggro');
    expect(best).toHaveTextContent('89%');
    expect(best).toHaveTextContent('8–1 in 9 games');
    expect(within(best).getByRole('img', { name: 'Colors: R' })).toBeInTheDocument();

    const toughest = screen.getByRole('link', { name: /^Toughest matchup/ });
    expect(toughest).toHaveTextContent('Dimir Control');
    expect(toughest).toHaveTextContent('25%');
    expect(toughest).toHaveTextContent('2–6 in 8 games');
    expect(within(toughest).getByRole('img', { name: 'Colors: U, B' })).toBeInTheDocument();
  });

  it('says small sample in a tile name when the rate is from fewer than 5 decided games', () => {
    render(<OpponentsSection {...props({ matchups: [row('Lifegain', 'Boros Mouse', 2, 1)] })} />);
    const tile = screen.getByRole('link', { name: /^Most faced/ });
    expect(tile).toHaveAccessibleName('Most faced: Lifegain, 67% win rate, small sample, 2–1 in 3 games');
    expect(tile).toHaveTextContent('(67%)');
  });

  it('leaves out a tile with no deck, and the tile row with no named decks', () => {
    const { rerender } = render(
      <OpponentsSection {...props({ matchups: [row('Lifegain', 'Boros Mouse', 2, 1), row(null, 'Boros Mouse', 1, 1)] })} />,
    );
    expect(screen.getByRole('link', { name: /^Most faced/ })).toHaveTextContent('Lifegain');
    expect(screen.queryByRole('link', { name: /^Best matchup/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Toughest matchup/ })).not.toBeInTheDocument();

    rerender(<OpponentsSection {...props({ matchups: [row(null, 'Boros Mouse', 1, 1)] })} />);
    expect(screen.queryByRole('link', { name: /^Most faced/ })).not.toBeInTheDocument();
    expect(document.querySelector('.opponents-section-tiles')).toBeNull();
    // "Not named" alone still makes a grid.
    expect(screen.getByRole('table', { name: 'Record against opponent decks' })).toHaveTextContent('Not named');
  });

  it('switches views with a segmented control and remembers the choice', async () => {
    const storage = stubStorage(null);
    const user = userEvent.setup();
    render(<OpponentsSection {...props()} />);

    expect(viewButton('Decks')).toHaveAttribute('aria-pressed', 'true');
    expect(viewButton('Colors')).toHaveAttribute('aria-pressed', 'false');
    expect(viewButton('People')).toHaveAttribute('aria-pressed', 'false');

    await user.click(viewButton('Colors'));
    expect(viewButton('Colors')).toHaveAttribute('aria-pressed', 'true');
    expect(viewButton('Decks')).toHaveAttribute('aria-pressed', 'false');
    expect(storage.setItem).toHaveBeenCalledWith(VIEW_KEY, 'colors');
    expect(screen.getByRole('table', { name: 'Record by opponent color combination' })).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Record against opponent decks' })).not.toBeInTheDocument();
  });

  it('reads the stored view', () => {
    stubStorage('people');
    render(<OpponentsSection {...props()} />);
    expect(viewButton('People')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Most-faced people table')).toBeInTheDocument();
  });

  it('falls back to Decks for an unknown stored view', () => {
    stubStorage('grid');
    render(<OpponentsSection {...props()} />);
    expect(viewButton('Decks')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('table', { name: 'Record against opponent decks' })).toBeInTheDocument();
  });

  it('falls back to Decks when storage throws, and still switches views', async () => {
    stubStorage('colors', { throws: true });
    const user = userEvent.setup();
    render(<OpponentsSection {...props()} />);
    expect(viewButton('Decks')).toHaveAttribute('aria-pressed', 'true');

    await user.click(viewButton('People'));
    expect(viewButton('People')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Most-faced people table')).toBeInTheDocument();
  });

  it('shows the deck grid with a search that filters rows', async () => {
    const user = userEvent.setup();
    render(<OpponentsSection {...props()} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    const table = screen.getByRole('table', { name: 'Record against opponent decks' });
    expect(table).toHaveTextContent('Lifegain');
    expect(table).toHaveTextContent('Dimir Control');

    await user.type(screen.getByRole('searchbox', { name: 'Search opponent decks' }), 'dimir');
    const filtered = screen.getByRole('table', { name: 'Record against opponent decks' });
    expect(filtered).toHaveTextContent('Dimir Control');
    expect(filtered).not.toHaveTextContent('Lifegain');
    expect(filtered).not.toHaveTextContent('Not named');

    // "Not named" is not a deck name: a search leaves it out even when the text matches.
    await user.clear(screen.getByRole('searchbox', { name: 'Search opponent decks' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search opponent decks' }), 'n');
    const matched = screen.getByRole('table', { name: 'Record against opponent decks' });
    expect(matched).toHaveTextContent('Lifegain');
    expect(matched).toHaveTextContent('Dimir Control');
    expect(matched).not.toHaveTextContent('Not named');

    await user.clear(screen.getByRole('searchbox', { name: 'Search opponent decks' }));
    expect(screen.getByRole('table', { name: 'Record against opponent decks' })).toHaveTextContent('Not named');
    await user.type(screen.getByRole('searchbox', { name: 'Search opponent decks' }), 'nothing like it');
    expect(screen.queryByRole('table', { name: 'Record against opponent decks' })).not.toBeInTheDocument();
    expect(screen.getByText('No opponent decks match.')).toBeInTheDocument();
  });

  it('goes back to the first page when the search changes', async () => {
    const many = Array.from({ length: 15 }, (_, index) =>
      row(`Deck ${String(index + 1).padStart(2, '0')}`, 'Boros Mouse', 30 - index, 0),
    );
    const user = userEvent.setup();
    render(<OpponentsSection {...props({ matchups: many, matchupDecks: [] })} />);

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByRole('table', { name: 'Record against opponent decks' })).toHaveTextContent('Deck 13');

    await user.type(screen.getByRole('searchbox', { name: 'Search opponent decks' }), 'deck');
    const table = screen.getByRole('table', { name: 'Record against opponent decks' });
    expect(table).toHaveTextContent('Deck 01');
    expect(table).not.toHaveTextContent('Deck 13');
  });

  it('says so when no constructed games are in view, with no tiles', () => {
    render(<OpponentsSection {...props({ matchups: [] })} />);
    expect(screen.getByText('No constructed games in view.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Most faced/ })).not.toBeInTheDocument();
    expect(document.querySelector('.opponents-section-tiles')).toBeNull();
  });

  it.each([
    ['decks', '/api/matchup/overview?days=30&grouping=exact'],
    ['colors', '/api/matchup/overview?days=30&view=colors'],
    ['people', '/api/matchup/overview?days=30&view=people'],
    ['meta', '/api/personal-meta?days=30&queue=all&insights=1'],
  ])('defers a restored %s tab until Matchups is nearby', (view, url) => {
    stubStorage(view);
    const fetcher = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetcher);
    const observe = vi.fn();
    const disconnect = vi.fn();
    let intersect!: (near: boolean) => void;
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void, options: IntersectionObserverInit) {
        expect(options.rootMargin).toBe('300px');
        intersect = (near) => callback([{ isIntersecting: near }]);
      }
      observe = observe;
      disconnect = disconnect;
    });
    const { container, unmount } = render(<OpponentsSection {...props({
      people: <PeopleMatchups top={[]} filters={FILTERS} />,
    })} />);
    expect(observe).toHaveBeenCalledWith(container.querySelector('.opponents-section-views'));
    intersect(false);
    expect(fetcher).not.toHaveBeenCalled();
    intersect(true);
    expect(disconnect).toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(url, { signal: expect.any(AbortSignal) });
    unmount();
    expect(fetcher).toHaveBeenCalledWith(url, { signal: expect.objectContaining({ aborted: true }) });
  });

  it('ignores a queued intersection after leaving a tab', () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const callbacks: Array<() => void> = [];
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        callbacks.push(() => callback([{ isIntersecting: true }]));
      }
      observe() {}
      disconnect() {}
    });
    render(<OpponentsSection {...props()} />);
    fireEvent.click(viewButton('Personal Meta'));
    expect(callbacks).toHaveLength(2);
    callbacks[0]();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('shows the color grid with each color linking to its games', async () => {
    const user = userEvent.setup();
    render(<OpponentsSection {...props()} />);
    await user.click(viewButton('Colors'));

    const table = screen.getByRole('table', { name: 'Record by opponent color combination' });
    expect(within(table).getByRole('link', { name: 'Azorius' })).toHaveAttribute(
      'href',
      gamesRouteHash({ days: 30, colors: 'WU' }),
    );
    expect(within(table).getByRole('columnheader', { name: /Boros Mouse/ })).toBeInTheDocument();
    expect(screen.queryByRole('searchbox', { name: 'Search opponent decks' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    const help = screen.getByRole('button', { name: 'About matchups' });
    await user.click(help);
    expect(help).toHaveAttribute('aria-expanded', 'true');
    const popup = screen.getByRole('dialog', { name: 'How colors are counted' });
    expect(popup).toHaveTextContent('Games with no cards revealed are left out.');
    expect(help.closest('section')).not.toContainElement(popup);
    await user.click(viewButton('People'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(help);
    expect(screen.getByRole('dialog')).toHaveTextContent('Each Best-of-3 match counts once.');
    await user.click(screen.getByRole('button', { name: 'Close matchup help' }));
    expect(help).toHaveAttribute('aria-expanded', 'false');
  });

  it.each([[undefined, 8], ['Boros Mouse', 5]] as const)(
    'explains the ranking threshold on %s and returns focus on Escape', async (deck, minimum) => {
      const user = userEvent.setup();
      render(<OpponentsSection {...props({ deck })} />);
      const help = screen.getByRole('button', { name: 'About matchups' });
      help.focus();
      await user.keyboard('{Enter}');
      const dialog = screen.getByRole('dialog', { name: 'How matchups are ranked' });
      expect(dialog).toHaveTextContent(minimum + ' decided games');
      expect(help.closest('section')?.querySelector('.section-description')).toBeNull();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(help).toHaveFocus();
    },
  );

  it.each([
    ['Personal Meta', 'Your Personal Meta', 'percentage points'],
    ['Commanders', 'Brawl matchups', 'same opposing commander'],
  ])('explains the active %s view on the deck page', async (view, title, detail) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    const user = userEvent.setup();
    render(<OpponentsSection {...props({ deck: 'Boros Mouse', commanders: <p>Commander table</p> })} />);
    await user.click(viewButton(view));
    await user.click(screen.getByRole('button', { name: 'About matchups' }));
    expect(screen.getByRole('dialog', { name: title })).toHaveTextContent(detail);
  });

  it('lists the colors with only All your decks without the per-deck split', async () => {
    const user = userEvent.setup();
    render(<OpponentsSection {...props({ opponentColorDecks: undefined })} />);
    await user.click(viewButton('Colors'));

    const table = screen.getByRole('table', { name: 'Record by opponent color combination' });
    expect(table).toHaveTextContent('Azorius');
    expect(table).toHaveTextContent('Mono-Red');
    expect(within(table).getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
      expect.stringContaining('Opponent colors'),
      expect.stringContaining('Faced'),
      expect.stringContaining('All your decks'),
    ]);
  });

  it('shows the people node in the People view', async () => {
    const user = userEvent.setup();
    render(<OpponentsSection {...props()} />);
    expect(screen.queryByText('Most-faced people table')).not.toBeInTheDocument();
    await user.click(viewButton('People'));
    expect(screen.getByText('Most-faced people table')).toBeInTheDocument();
  });

  it('offers Personal Meta next to Decks and loads it only on demand', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal('fetch', fetcher);
    const user = userEvent.setup();
    render(<OpponentsSection {...props({ deck: 'My deck' })} />);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/api/matchup/overview?deck=My+deck&days=30&grouping=exact']);
    await user.click(viewButton('Personal Meta'));
    expect(fetcher.mock.calls[1][0]).toContain('/api/personal-meta?deck=My+deck&days=30');
    expect(screen.queryByRole('link', { name: /^Most faced/ })).toBeNull();
    await user.click(viewButton('Decks'));
    expect(screen.getByRole('table', { name: 'Record against opponent decks' })).toBeVisible();
  });

  it('links a deck from its row label to its page, with the filters', () => {
    render(<OpponentsSection {...props()} />);
    const table = screen.getByRole('table', { name: 'Record against opponent decks' });
    expect(within(table).getByRole('link', { name: 'Lifegain' })).toHaveAttribute('href', '#/matchup/Lifegain?days=30');
    expect(within(table).getByRole('link', { name: 'Dimir Control' })).toHaveAttribute('href', '#/matchup/Dimir%20Control?days=30');
    // Unnamed games open a dialog instead of a matchup route.
    const notNamed = within(table).getByRole('rowheader', { name: /Not named/ });
    expect(within(notNamed).getByRole('button', { name: 'Not named' })).toBeVisible();
    // No in-place view any more.
    expect(screen.queryByTestId('matchup-focus')).toBeNull();
  });

  it('links deck cells to their pairing and leaves the total unfiltered', () => {
    render(<OpponentsSection {...props()} />);
    const cell = screen.getByRole('link', { name: /^Dimir Control vs Golgari Annex/ });
    expect(cell).toHaveAttribute('href', '#/matchup/Dimir%20Control?deck=Golgari+Annex&days=30');
    expect(cell.tabIndex).toBe(0);
    expect(screen.getByRole('link', { name: /^Dimir Control vs All your decks/ })).toHaveAttribute(
      'href',
      '#/matchup/Dimir%20Control?days=30',
    );
  });

  it('keeps row filters separate from field shares and the highlight cards', async () => {
    const user = userEvent.setup();
    render(<OpponentsSection {...props({ matchups: [...MATCHUPS, row('Rare', 'Golgari Annex', 2, 1, 6)] })} />);
    const table = screen.getByRole('table');
    await user.selectOptions(screen.getByLabelText('Min. games'), '5');
    expect(table).toHaveTextContent('Rare');
    await user.click(screen.getByLabelText('Hide small samples'));
    expect(table).not.toHaveTextContent('Rare');
    await user.selectOptions(screen.getByLabelText('Min. games'), '10');
    expect(table).not.toHaveTextContent('Mono-Red Aggro');
    expect(screen.getByRole('link', { name: /^Best matchup/ })).toHaveTextContent('15.8% of field');
  });

  it('compares a deck beyond the first seven and returns to the same selection', async () => {
    HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); };
    const user = userEvent.setup();
    const matchups = Array.from({ length: 9 }, (_, i) => row('Lifegain', 'Deck ' + i, 9 - i, 0));
    const view = render(<OpponentsSection {...props({ matchups })} />);
    await user.click(screen.getByRole('button', { name: 'Compare decks (7)' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('checkbox', { name: 'Deck 8' })).toBeDisabled();
    await user.click(dialog.getByRole('button', { name: 'Clear all' }));
    expect(dialog.getByRole('button', { name: 'Apply' })).toBeDisabled();
    await user.type(dialog.getByRole('searchbox'), 'Deck 8');
    await user.click(dialog.getByRole('checkbox', { name: 'Deck 8' }));
    await user.click(dialog.getByRole('button', { name: 'Apply' }));
    view.unmount();
    render(<OpponentsSection {...props({ matchups })} />);
    expect(screen.queryByRole('columnheader', { name: /Deck 0/ })).toBeNull();
    expect(screen.getByRole('link', { name: /^Lifegain vs Deck 8/ })).toHaveAttribute('href', '#/matchup/Lifegain?deck=Deck+8&days=30');
    expect(screen.getByRole('link', { name: /^Lifegain vs All your decks/ })).toHaveTextContent('45–0');
    await user.click(screen.getByRole('button', { name: 'Compare decks (1)' }));
    await user.click(screen.getByRole('button', { name: 'Use most played' }));
    expect(screen.getByRole('columnheader', { name: /Deck 0/ })).toBeVisible();
  });

  it('shows recent results in play order and links plan icons straight to the guide', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ rows: [
      { names: ['Lifegain'], recent: ['loss', 'win'], plans: { 'Boros Mouse': 'saved', 'Golgari Annex': 'changed' } },
      { names: ['Dimir Control'], recent: [], plans: { 'Golgari Annex': 'missing' } },
    ] }) }));
    render(<OpponentsSection {...props()} />);
    expect(await screen.findByRole('link', { name: /^Saved plan/ })).toHaveAttribute(
      'href', '#/matchup/Lifegain?deck=Boros+Mouse&days=30&tab=sideboard');
    expect(screen.getByRole('link', { name: /^List changed/ })).toHaveAttribute(
      'href', '#/matchup/Lifegain?deck=Golgari+Annex&days=30&tab=sideboard');
    expect(screen.getByRole('link', { name: /^No plan/ })).toHaveAttribute(
      'href', '#/matchup/Dimir%20Control?deck=Golgari+Annex&days=30&tab=sideboard');
    expect(screen.getByRole('link', { name: /^Most faced/ })).toHaveTextContent('WL');
  });

  it('links the tiles to their decks', () => {
    render(<OpponentsSection {...props({ filters: { deck: 'Boros Mouse', format: 'Ladder', since: '2026-06-01' } })} />);
    const href = screen.getByRole('link', { name: /^Best matchup/ }).getAttribute('href') ?? '';
    expect(parseMatchupRoute(href)).toEqual({
      name: 'Mono-Red Aggro',
      group: false,
      filters: { deck: 'Boros Mouse', format: 'Ladder', since: '2026-06-01' },
    });
    expect(screen.getByRole('link', { name: /^Toughest matchup/ })).toHaveAttribute(
      'href',
      '#/matchup/Dimir%20Control?deck=Boros+Mouse&format=Ladder&since=2026-06-01',
    );
  });

  it('marks this history entry on a plain click, so Back lands on Matchups', () => {
    render(<OpponentsSection {...props()} />);
    const link = within(screen.getByRole('table', { name: 'Record against opponent decks' })).getByRole('link', { name: 'Lifegain' });
    // A click that opens a new tab leaves this entry alone.
    fireEvent.click(link, { button: 0, metaKey: true });
    fireEvent.click(link, { button: 0, ctrlKey: true });
    expect(takeReturnSection()).toBeNull();
    fireEvent.click(link, { button: 0 });
    expect(takeReturnSection()).toBe('opponents');
    // Read once.
    expect(takeReturnSection()).toBeNull();
    // A tile's link marks it too: any link to another page does.
    fireEvent.click(screen.getByRole('link', { name: /^Most faced/ }));
    expect(takeReturnSection()).toBe('opponents');
  });

  it('keeps the grid sort, page and search for the tab when shown again', async () => {
    const many = Array.from({ length: 15 }, (_, index) =>
      row(`Deck ${String(index + 1).padStart(2, '0')}`, 'Boros Mouse', 30 - index, 0),
    );
    const user = userEvent.setup();
    const first = render(<OpponentsSection {...props({ matchups: many, matchupDecks: [] })} />);
    await user.click(screen.getByRole('button', { name: /^Opponent deck/ }));
    await user.click(screen.getByRole('button', { name: /^Opponent deck/ }));
    // Z–A by name: Deck 15 first; page 2 holds Deck 03 to Deck 01.
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByRole('table', { name: 'Record against opponent decks' })).toHaveTextContent('Deck 01');
    first.unmount();

    render(<OpponentsSection {...props({ matchups: many, matchupDecks: [] })} />);
    const table = screen.getByRole('table', { name: 'Record against opponent decks' });
    expect(table).toHaveTextContent('Deck 01');
    expect(table).not.toHaveTextContent('Deck 15');
    expect(within(table).getByRole('columnheader', { name: /Opponent deck/ })).toHaveAttribute('aria-sort', 'descending');
  });

  it('keeps the search text for the tab when shown again', async () => {
    const user = userEvent.setup();
    const first = render(<OpponentsSection {...props()} />);
    await user.type(screen.getByRole('searchbox', { name: 'Search opponent decks' }), 'dimir');
    first.unmount();

    render(<OpponentsSection {...props()} />);
    expect(screen.getByRole('searchbox', { name: 'Search opponent decks' })).toHaveValue('dimir');
    const table = screen.getByRole('table', { name: 'Record against opponent decks' });
    expect(table).toHaveTextContent('Dimir Control');
    expect(table).not.toHaveTextContent('Lifegain');
  });

  it('keeps the page only for the same search and grouping', async () => {
    const many = Array.from({ length: 15 }, (_, index) =>
      row(`Deck ${String(index + 1).padStart(2, '0')}`, 'Boros Mouse', 30 - index, 0),
    );
    const user = userEvent.setup();
    const first = render(<OpponentsSection {...props({ matchups: many, matchupDecks: [] })} />);
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    first.unmount();
    sessionStorage.setItem('tapps.overview.opponentsSearch', 'deck');

    render(<OpponentsSection {...props({ matchups: many, matchupDecks: [] })} />);
    expect(screen.getByRole('table', { name: 'Record against opponent decks' })).toHaveTextContent('Deck 01');
  });

  it('renders the grid with no pips and no name tag without matchupDecks', () => {
    render(<OpponentsSection {...props({ matchupDecks: undefined })} />);
    const table = screen.getByRole('table', { name: 'Record against opponent decks' });
    expect(table).toHaveTextContent('Lifegain');
    expect(within(table).queryAllByRole('img', { name: /^Colors:/ })).toHaveLength(0);
    expect(table).not.toHaveTextContent('Meta list');
    expect(table).not.toHaveTextContent('Deck AI');
  });

  describe('grouping by archetype', () => {
    const GROUPED: MatchupRow[] = [
      row('Mono-White Lifegain', 'Boros Mouse', 6, 4),
      row('Orzhov Lifegain', 'Boros Mouse', 1, 3),
      row('Orzhov Lifegain', 'Golgari Annex', 2, 0),
      row('Azorius Control', 'Golgari Annex', 2, 6),
      row('Dimir Control', 'Boros Mouse', 1, 1),
      row(null, 'Boros Mouse', 10, 10),
    ];
    const GROUPED_INFO: MatchupDeckInfo[] = [
      { opponent_deck: 'Mono-White Lifegain', colors: 'W', source: 'rule', type: 'Lifegain', group: 'Lifegain' },
      { opponent_deck: 'Orzhov Lifegain', colors: 'WB', source: 'ai', type: 'Lifegain', group: 'Lifegain' },
      { opponent_deck: 'Azorius Control', colors: 'WU', source: 'list', type: 'Control', group: 'Azorius Control' },
      { opponent_deck: 'Dimir Control', colors: 'UB', source: 'rule', type: 'Control', group: 'Dimir Control' },
    ];
    const grouped = () => props({ matchups: GROUPED, matchupDecks: GROUPED_INFO });

    function rowLabels(): string[] {
      const table = screen.getByRole('table', { name: 'Record against opponent decks' });
      return within(table)
        .getAllByRole('rowheader')
        .map((cell) => cell.querySelector('.opponent-grid-label-text')?.textContent ?? '');
    }

    function groupingButton(name: string) {
      return within(screen.getByRole('group', { name: 'Group opponent decks' })).getByRole('button', { name });
    }

    it('shows one row per archetype by default, and exact names from the switch', async () => {
      const storage = stubStorage(null);
      const user = userEvent.setup();
      render(<OpponentsSection {...grouped()} />);
      expect(rowLabels()).toEqual(['Lifegain', 'Azorius Control', 'Dimir Control', 'Not named']);
      expect(groupingButton('Archetype')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('Group:')).toBeInTheDocument();

      await user.click(groupingButton('Exact name'));
      expect(rowLabels()).toEqual(['Mono-White Lifegain', 'Azorius Control', 'Orzhov Lifegain', 'Dimir Control', 'Not named']);
      expect(groupingButton('Exact name')).toHaveAttribute('aria-pressed', 'true');
      expect(storage.setItem).toHaveBeenCalledWith(GROUPING_KEY, 'exact');
    });

    it('reads the stored grouping', () => {
      stubStorage(null, { grouping: 'exact' });
      render(<OpponentsSection {...grouped()} />);
      expect(groupingButton('Exact name')).toHaveAttribute('aria-pressed', 'true');
      expect(rowLabels()[0]).toBe('Mono-White Lifegain');
    });

    it('groups when storage throws, and still switches', async () => {
      stubStorage(null, { throws: true });
      const user = userEvent.setup();
      render(<OpponentsSection {...grouped()} />);
      expect(rowLabels()[0]).toBe('Lifegain');
      await user.click(groupingButton('Exact name'));
      expect(rowLabels()[0]).toBe('Mono-White Lifegain');
    });

    it('has no switch when the payload names no groups', () => {
      render(<OpponentsSection {...props()} />);
      expect(screen.queryByRole('group', { name: 'Group opponent decks' })).toBeNull();
    });

    it('has no switch outside the Decks view', async () => {
      const user = userEvent.setup();
      render(<OpponentsSection {...grouped()} />);
      await user.click(viewButton('Colors'));
      expect(screen.queryByRole('group', { name: 'Group opponent decks' })).toBeNull();
    });

    it('finds a group by any name in it', async () => {
      const user = userEvent.setup();
      render(<OpponentsSection {...grouped()} />);
      await user.type(screen.getByRole('searchbox', { name: 'Search opponent decks' }), 'orzhov');
      expect(rowLabels()).toEqual(['Lifegain']);
    });

    it('links a group to its page by the group name, and a one-name group by the name', () => {
      render(<OpponentsSection {...grouped()} filters={{ format: 'Ladder' }} />);
      const table = screen.getByRole('table', { name: 'Record against opponent decks' });
      expect(within(table).getByRole('link', { name: 'Lifegain' })).toHaveAttribute('href', '#/matchup/Lifegain?group=1&format=Ladder');
      expect(screen.getByRole('link', { name: /^Lifegain vs Boros Mouse/ })).toHaveAttribute(
        'href',
        '#/matchup/Lifegain?group=1&deck=Boros+Mouse&format=Ladder',
      );
      expect(within(table).getByRole('link', { name: 'Azorius Control' })).toHaveAttribute(
        'href',
        '#/matchup/Azorius%20Control?format=Ladder',
      );
    });

    it('links exact names from the Exact name switch', async () => {
      const user = userEvent.setup();
      render(<OpponentsSection {...grouped()} />);
      await user.click(groupingButton('Exact name'));
      const table = screen.getByRole('table', { name: 'Record against opponent decks' });
      expect(within(table).getByRole('link', { name: 'Orzhov Lifegain' })).toHaveAttribute(
        'href',
        '#/matchup/Orzhov%20Lifegain?days=30',
      );
    });

    it('fills the tiles from the groups', () => {
      render(<OpponentsSection {...grouped()} />);
      expect(screen.getByRole('link', { name: /^Most faced/ })).toHaveTextContent('Lifegain');
      expect(screen.getByRole('link', { name: /^Most faced/ })).toHaveTextContent('16 games');
    });

  });
});

describe('OpponentsSection for one deck (the deck page)', () => {
  const DECK = 'Boros Mouse';
  const DECK_VIEW_KEY = 'tapps.deck.opponentsView';
  const ROWS: MatchupRow[] = [
    { ...row('Mono-White Lifegain', DECK, 6, 4), g1_wins: 1, g1_losses: 1, later_wins: 2, later_losses: 0 },
    row('Orzhov Lifegain', DECK, 1, 3),
    row('Dimir Control', DECK, 2, 6),
    row(null, DECK, 10, 10),
  ];
  const INFO: MatchupDeckInfo[] = [
    { opponent_deck: 'Mono-White Lifegain', colors: 'W', source: 'rule', type: 'Lifegain', group: 'Lifegain' },
    { opponent_deck: 'Orzhov Lifegain', colors: 'WB', source: 'rule', type: 'Lifegain', group: 'Lifegain' },
    { opponent_deck: 'Dimir Control', colors: 'UB', source: 'ai', type: 'Control', group: 'Dimir Control' },
  ];
  let stored: Record<string, string>;

  beforeEach(() => {
    stored = {};
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key: string) => stored[key] ?? null),
      setItem: vi.fn((key: string, value: string) => {
        stored[key] = value;
      }),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
    window.history.replaceState(null, '', '#');
  });

  function deckProps(overrides: Partial<OpponentsSectionProps> = {}): OpponentsSectionProps {
    return {
      deck: DECK,
      matchups: ROWS,
      matchupDecks: INFO,
      opponentColors: COLORS,
      filters: { days: 30 },
      ...overrides,
    };
  }

  function headerTexts(table: HTMLElement): string[] {
    return within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent?.replace(/[↕↑↓]/g, '').trim() ?? '');
  }

  it('shows Decks, Colors, Personal Meta and optionally Commanders, never People, under its own id', () => {
    const { rerender } = render(<OpponentsSection {...deckProps()} />);
    expect(document.getElementById('deck-opponents')).not.toBeNull();
    expect(document.getElementById('opponents')).toBeNull();
    const names = () => within(screen.getByRole('group', { name: 'Matchups view' })).getAllByRole('button').map((b) => b.textContent);
    expect(names()).toEqual(['Decks', 'Colors', 'Personal Meta']);
    rerender(<OpponentsSection {...deckProps({ commanders: <p>Commander table</p> })} />);
    expect(names()).toEqual(['Decks', 'Colors', 'Commanders', 'Personal Meta']);
  });

  it('draws one deck as the grid: Record, then Bo3 game 1 and Bo3 games 2–3, with tiles above', () => {
    render(<OpponentsSection {...deckProps()} />);
    const table = screen.getByRole('table', { name: 'Record against opponent decks' });
    expect(headerTexts(table)).toEqual(['Opponent deck', 'Faced', 'Record', 'Bo3 game 1', 'Bo3 games 2–3']);
    const lifegain = within(table).getByRole('link', { name: 'Lifegain' });
    expect(lifegain).toHaveAttribute('href', '#/matchup/Lifegain?group=1&deck=Boros+Mouse&days=30');
    // Record is the deck's total; the Bo3 halves are the rows' game numbers.
    expect(screen.getByRole('link', { name: /^Lifegain vs Boros Mouse: 7–7 in 14 games/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Lifegain, Bo3 game 1: 1–1 in 2 games/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Lifegain, Bo3 games 2–3: 2–0 in 2 games/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Most faced/ })).toHaveAttribute(
      'href',
      '#/matchup/Lifegain?group=1&deck=Boros+Mouse&days=30',
    );
  });

  it('has no Bo3 columns without Bo3 games', () => {
    render(<OpponentsSection {...deckProps({ matchups: [row('Dimir Control', DECK, 2, 6)] })} />);
    const table = screen.getByRole('table', { name: 'Record against opponent decks' });
    expect(headerTexts(table)).toEqual(['Opponent deck', 'Faced', 'Record']);
  });

  it('sorts the Bo3 columns by win rate', async () => {
    const user = userEvent.setup();
    const rows = [
      { ...row('Dimir Control', DECK, 4, 1), g1_wins: 0, g1_losses: 2 },
      { ...row('Azorius Control', DECK, 1, 4), g1_wins: 2, g1_losses: 0 },
    ];
    render(<OpponentsSection {...deckProps({ matchups: rows, matchupDecks: [] })} />);
    await user.click(screen.getByRole('button', { name: 'Bo3 game 1' }));
    const labels = within(screen.getByRole('table', { name: 'Record against opponent decks' }))
      .getAllByRole('rowheader')
      .map((cell) => cell.querySelector('.opponent-grid-label-text')?.textContent);
    expect(labels).toEqual(['Azorius Control', 'Dimir Control']);
  });

  it('loads deck-specific art, share and recent results and puts the plan only on Record', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ rows: [
      { names: ['Mono-White Lifegain', 'Orzhov Lifegain'], card: 'Ajani', recent: ['loss', 'win'],
        plans: { [DECK]: 'changed', 'Other deck': 'saved' } },
      { names: ['Dimir Control'], card: null, recent: [], plans: { 'Other deck': 'missing' } },
    ] }) });
    vi.stubGlobal('fetch', fetcher);
    render(<OpponentsSection {...deckProps({ filters: { format: 'Ladder', days: 30 } })} />);
    const plan = await screen.findByRole('link', { name: /^List changed/ });
    expect(fetcher.mock.calls[0][0]).toBe('/api/matchup/overview?deck=Boros+Mouse&format=Ladder&days=30&grouping=archetype');
    expect(plan).toHaveAttribute('href', '#/matchup/Lifegain?group=1&deck=Boros+Mouse&format=Ladder&days=30&tab=sideboard');
    expect(plan.closest('td')).toHaveClass('opponent-grid-total');
    expect(document.querySelectorAll('.grid-plan-link')).toHaveLength(1);
    expect(plan.closest('tr')?.querySelector('.grid-has-art .grid-opponent-art')).toBeInTheDocument();
    const tile = screen.getByRole('link', { name: /^Most faced/ });
    expect(tile).toHaveTextContent('33.3% of field');
    expect(tile).toHaveTextContent('WL');
    expect(screen.queryByRole('button', { name: /Compare decks/ })).toBeNull();
  });

  it('keeps the BO3 split and omits plan indicators if the optional details are unavailable', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal('fetch', fetcher);
    stored[GROUPING_KEY] = 'exact';
    render(<OpponentsSection {...deckProps()} />);
    expect(fetcher.mock.calls[0][0]).toBe('/api/matchup/overview?deck=Boros+Mouse&days=30&grouping=exact');
    expect(await screen.findByRole('link', { name: /^Mono-White Lifegain, Bo3 game 1/ })).toBeVisible();
    expect(screen.queryByRole('link', { name: /^No plan/ })).toBeNull();
    expect(document.querySelector('.grid-plan-key')).toBeNull();
  });

  it('keeps sample filters per deck and preserves full field shares and BO3 splits', async () => {
    const user = userEvent.setup();
    sessionStorage.setItem('tapps.overview.matchupGrid', JSON.stringify({ minimum: 50 }));
    const first = render(<OpponentsSection {...deckProps()} />);
    const minimum = screen.getByRole('combobox', { name: 'Min. games' });
    expect(minimum).toHaveValue('1');
    await user.selectOptions(minimum, '10');
    const table = screen.getByRole('table', { name: 'Record against opponent decks' });
    expect(table).not.toHaveTextContent('Dimir Control');
    expect(table).toHaveTextContent('Bo3 game 1');
    expect(screen.getByRole('link', { name: /^Most faced/ })).toHaveTextContent('33.3% of field');
    first.unmount();
    const other = render(<OpponentsSection {...deckProps({ deck: 'Other deck' })} />);
    expect(screen.getByRole('combobox', { name: 'Min. games' })).toHaveValue('1');
    other.unmount();
    render(<OpponentsSection {...deckProps()} />);
    expect(screen.getByRole('combobox', { name: 'Min. games' })).toHaveValue('10');
  });

  it('filters colors and opens games and archetypes for this deck and period', async () => {
    const user = userEvent.setup();
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ rows: [], colors: {
      WU: [{ group: 'Control', names: ['Azorius Control'], games: 5, wins: 3, losses: 2 }],
    } }) });
    vi.stubGlobal('fetch', fetcher);
    render(<OpponentsSection {...deckProps()} />);
    await user.click(viewButton('Colors'));
    const table = screen.getByRole('table', { name: 'Record by opponent color combination' });
    expect(headerTexts(table)).toEqual(['Opponent colors', 'Faced', 'Record']);
    const games = gamesRouteHash({ days: 30, deck: DECK, colors: 'WU' });
    expect(within(table).getByRole('link', { name: 'Azorius' })).toHaveAttribute('href', games);
    expect(screen.getByRole('link', { name: /^Most faced/ })).toHaveAttribute('href', games);
    expect(screen.queryByRole('button', { name: /Compare decks/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Two colors' }));
    expect(table).not.toHaveTextContent('Mono-Red');
    await user.click(await screen.findByRole('button', { name: 'Show archetypes for Azorius' }));
    expect(fetcher.mock.calls.map(([url]) => url)).toContain('/api/matchup/overview?deck=Boros+Mouse&days=30&view=colors');
    expect(within(table).getByRole('link', { name: /^Azorius Control/ })).toHaveAttribute(
      'href', '#/matchup/Azorius%20Control?deck=Boros+Mouse&days=30');
    await user.click(screen.getByRole('button', { name: 'All colors' }));
    expect(table).toHaveTextContent('Mono-Red');
    await user.click(screen.getByRole('checkbox', { name: 'Hide small samples' }));
    expect(table).not.toHaveTextContent('Mono-Red');
    expect(table).toHaveTextContent('Azorius');
    expect(sessionStorage.getItem('tapps.overview.colorGrid')).toBeNull();
    expect(sessionStorage.getItem('tapps.overview.colorGrid.size')).toBeNull();
  });

  it('remembers the view under its own key, apart from the Overview', async () => {
    const user = userEvent.setup();
    render(<OpponentsSection {...deckProps()} />);
    await user.click(viewButton('Colors'));
    expect(stored).toEqual({ 'tapps.deck.opponentsView': 'colors' });
    expect(stored[VIEW_KEY]).toBeUndefined();
  });

  it('opens on the first view with rows when the remembered one has none, keeping the choice', () => {
    stored[DECK_VIEW_KEY] = 'decks';
    render(<OpponentsSection {...deckProps({ matchups: [], commanders: <p>Commander table</p> })} />);
    expect(viewButton('Colors')).toHaveAttribute('aria-pressed', 'true');
    expect(stored[DECK_VIEW_KEY]).toBe('decks');
  });

  it('opens on Commanders when neither decks nor colors have rows', () => {
    render(<OpponentsSection {...deckProps({ matchups: [], opponentColors: [], commanders: <p>Commander table</p> })} />);
    expect(viewButton('Commanders')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Commander table')).toBeInTheDocument();
  });

  it('keeps search, sort and page per deck for the tab when shown again', async () => {
    const many = Array.from({ length: 15 }, (_, index) =>
      row(`Deck ${String(index + 1).padStart(2, '0')}`, DECK, 30 - index, 0),
    );
    const user = userEvent.setup();
    const first = render(<OpponentsSection {...deckProps({ matchups: many, matchupDecks: [] })} />);
    await user.click(screen.getByRole('button', { name: /^Opponent deck/ }));
    await user.click(screen.getByRole('button', { name: /^Opponent deck/ }));
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByRole('table', { name: 'Record against opponent decks' })).toHaveTextContent('Deck 01');
    first.unmount();

    const again = render(<OpponentsSection {...deckProps({ matchups: many, matchupDecks: [] })} />);
    expect(screen.getByRole('table', { name: 'Record against opponent decks' })).toHaveTextContent('Deck 01');
    expect(screen.getByRole('table', { name: 'Record against opponent decks' })).not.toHaveTextContent('Deck 15');
    await user.type(screen.getByRole('searchbox', { name: 'Search opponent decks' }), 'deck 1');
    again.unmount();

    render(<OpponentsSection {...deckProps({ matchups: many, matchupDecks: [] })} />);
    expect(screen.getByRole('searchbox', { name: 'Search opponent decks' })).toHaveValue('deck 1');
    // Another deck starts fresh, and the Overview's search is its own.
    cleanup();
    render(<OpponentsSection {...deckProps({ deck: 'Izzet Spells', matchups: many, matchupDecks: [] })} />);
    expect(screen.getByRole('searchbox', { name: 'Search opponent decks' })).toHaveValue('');
    expect(sessionStorage.getItem('tapps.overview.opponentsSearch')).toBeNull();
  });

  it('marks the history entry for its own section on a plain click', () => {
    render(<OpponentsSection {...deckProps()} />);
    const table = screen.getByRole('table', { name: 'Record against opponent decks' });
    fireEvent.click(within(table).getByRole('link', { name: 'Lifegain' }), { button: 0 });
    expect(takeReturnSection()).toBe('deck-opponents');
  });
});
