import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchupDeckInfo, MatchupRow, OpponentColorDeckRow, OpponentColorRow, SnapshotFilters } from '../api';
import { gamesRouteHash } from '../routes';
import type { MatchupFocusProps } from './MatchupFocus';
import { OpponentsSection, type OpponentsSectionProps } from './OpponentsSection';

const focusProps = vi.hoisted(() => ({ last: null as MatchupFocusProps | null }));

// The focus view fetches; here it only has to show what it was given.
vi.mock('./MatchupFocus', () => ({
  MatchupFocus: (props: MatchupFocusProps) => {
    focusProps.last = props;
    return (
      <div data-testid="matchup-focus">
        <p>Focus on {props.opponentDeck}</p>
        <p>Names: {(props.names ?? []).join(', ')}</p>
        <p>Own decks: {(props.ownDecks ?? []).map((row) => row.deck_name).join(', ')}</p>
        {props.renderNameAction?.((props.names ?? [props.opponentDeck])[0], 8)}
        <button type="button" ref={(button) => button?.focus()} onClick={props.onClose}>
          Close focus
        </button>
      </div>
    );
  },
}));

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
  return within(screen.getByRole('group', { name: 'Opponents view' })).getByRole('button', { name });
}

describe('OpponentsSection', () => {
  beforeEach(() => {
    focusProps.last = null;
    stubStorage(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the Most faced, Best matchup and Toughest matchup tiles', () => {
    render(<OpponentsSection {...props()} />);

    const mostFaced = screen.getByRole('button', { name: /^Most faced/ });
    expect(mostFaced).toHaveTextContent('Lifegain');
    expect(mostFaced).toHaveTextContent('50%');
    expect(mostFaced).toHaveTextContent('7–7 in 14 games');
    expect(within(mostFaced).getByRole('img', { name: 'Colors: W' })).toBeInTheDocument();

    expect(mostFaced).toHaveAccessibleName('Most faced: Lifegain, 50% win rate, 7–7 in 14 games');

    const best = screen.getByRole('button', { name: /^Best matchup/ });
    expect(best).toHaveTextContent('Mono-Red Aggro');
    expect(best).toHaveTextContent('89%');
    expect(best).toHaveTextContent('8–1 in 9 games');
    expect(within(best).getByRole('img', { name: 'Colors: R' })).toBeInTheDocument();

    const toughest = screen.getByRole('button', { name: /^Toughest matchup/ });
    expect(toughest).toHaveTextContent('Dimir Control');
    expect(toughest).toHaveTextContent('25%');
    expect(toughest).toHaveTextContent('2–6 in 8 games');
    expect(within(toughest).getByRole('img', { name: 'Colors: U, B' })).toBeInTheDocument();
  });

  it('says small sample in a tile name when the rate is from fewer than 5 decided games', () => {
    render(<OpponentsSection {...props({ matchups: [row('Lifegain', 'Boros Mouse', 2, 1)] })} />);
    const tile = screen.getByRole('button', { name: /^Most faced/ });
    expect(tile).toHaveAccessibleName('Most faced: Lifegain, 67% win rate, small sample, 2–1 in 3 games');
    expect(tile).toHaveTextContent('(67%)');
  });

  it('leaves out a tile with no deck, and the tile row with no named decks', () => {
    const { rerender } = render(
      <OpponentsSection {...props({ matchups: [row('Lifegain', 'Boros Mouse', 2, 1), row(null, 'Boros Mouse', 1, 1)] })} />,
    );
    expect(screen.getByRole('button', { name: /^Most faced/ })).toHaveTextContent('Lifegain');
    expect(screen.queryByRole('button', { name: /^Best matchup/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Toughest matchup/ })).not.toBeInTheDocument();

    rerender(<OpponentsSection {...props({ matchups: [row(null, 'Boros Mouse', 1, 1)] })} />);
    expect(screen.queryByRole('button', { name: /^Most faced/ })).not.toBeInTheDocument();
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
    expect(screen.queryByText(/Inferred from the cards/)).not.toBeInTheDocument();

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
    expect(screen.queryByRole('button', { name: /^Most faced/ })).not.toBeInTheDocument();
    expect(document.querySelector('.opponents-section-tiles')).toBeNull();
  });

  it('shows the color grid with each color linking to its games', async () => {
    const user = userEvent.setup();
    render(<OpponentsSection {...props()} />);
    await user.click(viewButton('Colors'));

    const table = screen.getByRole('table', { name: 'Record by opponent color combination' });
    expect(within(table).getByRole('link', { name: 'Azorius' })).toHaveAttribute(
      'href',
      gamesRouteHash({ colors: 'WU' }),
    );
    expect(within(table).getByRole('columnheader', { name: /Boros Mouse/ })).toBeInTheDocument();
    expect(screen.queryByRole('searchbox', { name: 'Search opponent decks' })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Inferred from the cards each opponent revealed. Games where they showed only colorless cards count as Colorless; games where they showed none are left out.',
      ),
    ).toBeInTheDocument();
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

  it('opens a deck from its row label in place of the tiles and views', async () => {
    const user = userEvent.setup();
    render(<OpponentsSection {...props()} />);

    const table = screen.getByRole('table', { name: 'Record against opponent decks' });
    await user.click(within(table).getByRole('button', { name: 'Lifegain' }));

    expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Focus on Lifegain');
    expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Own decks: Boros Mouse, Golgari Annex');
    expect(focusProps.last?.ownDecks).toEqual([MATCHUPS[0], MATCHUPS[1]]);
    expect(focusProps.last?.info).toEqual(DECK_INFO[0]);
    expect(focusProps.last?.filters).toBe(FILTERS);
    expect(screen.queryByRole('group', { name: 'Opponents view' })).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Record against opponent decks' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Most faced/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Close focus' }));
    expect(screen.queryByTestId('matchup-focus')).not.toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Record against opponent decks' })).getByRole('button', { name: 'Lifegain' })).toHaveFocus();
    expect(viewButton('Decks')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('table', { name: 'Record against opponent decks' })).toBeInTheDocument();
  });

  it('opens a deck from a cell', async () => {
    const user = userEvent.setup();
    render(<OpponentsSection {...props()} />);

    await user.click(screen.getByRole('button', { name: /^Dimir Control vs Golgari Annex/ }));
    expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Focus on Dimir Control');
    expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Own decks: Golgari Annex');
  });

  it('opens a deck from a tile and closes back to the view it came from', async () => {
    stubStorage('people');
    const user = userEvent.setup();
    render(<OpponentsSection {...props()} />);

    await user.click(screen.getByRole('button', { name: /^Best matchup/ }));
    expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Focus on Mono-Red Aggro');
    expect(screen.getByText('Most-faced people table')).not.toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Close focus' }));
    expect(viewButton('People')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Most-faced people table')).toBeInTheDocument();
  });

  it('shows the grid again when the focused deck leaves the rows', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<OpponentsSection {...props()} />);
    await user.click(screen.getByRole('button', { name: /^Toughest matchup/ }));
    expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Focus on Dimir Control');

    rerender(<OpponentsSection {...props({ matchups: MATCHUPS.filter((item) => item.opponent_deck !== 'Dimir Control') })} />);
    expect(screen.queryByTestId('matchup-focus')).not.toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Record against opponent decks' })).toBeInTheDocument();
    // A filter change is not a close: keyboard focus is not pulled back to the grid.
    expect(screen.getByRole('button', { name: /^Toughest matchup/ })).not.toHaveFocus();

    // It does not come back on its own when the deck returns.
    rerender(<OpponentsSection {...props()} />);
    expect(screen.queryByTestId('matchup-focus')).not.toBeInTheDocument();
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

    it('opens a group with every name in it and your decks summed over them', async () => {
      const user = userEvent.setup();
      render(<OpponentsSection {...grouped()} />);
      const table = screen.getByRole('table', { name: 'Record against opponent decks' });
      await user.click(within(table).getByRole('button', { name: 'Lifegain' }));

      expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Focus on Lifegain');
      expect(focusProps.last?.names).toEqual(['Mono-White Lifegain', 'Orzhov Lifegain']);
      expect(focusProps.last?.info).toEqual({ opponent_deck: 'Lifegain', colors: 'W', source: '' });
      expect(focusProps.last?.ownDecks).toEqual([
        { ...GROUPED[0], games: 14, wins: 7, losses: 7, win_rate: 50 },
        GROUPED[2],
      ]);
    });

    it('opens a one-name group with that name and its own info', async () => {
      const user = userEvent.setup();
      render(<OpponentsSection {...grouped()} />);
      const table = screen.getByRole('table', { name: 'Record against opponent decks' });
      await user.click(within(table).getByRole('button', { name: 'Azorius Control' }));
      expect(focusProps.last?.names).toEqual(['Azorius Control']);
      expect(focusProps.last?.info).toEqual(GROUPED_INFO[2]);
    });

    it('fills the tiles from the groups', () => {
      render(<OpponentsSection {...grouped()} />);
      expect(screen.getByRole('button', { name: /^Most faced/ })).toHaveTextContent('Lifegain');
      expect(screen.getByRole('button', { name: /^Most faced/ })).toHaveTextContent('16 games');
    });

    it('passes the name action on to the focus view', async () => {
      const action = vi.fn(() => null);
      const user = userEvent.setup();
      render(<OpponentsSection {...grouped()} renderNameAction={action} />);
      const table = screen.getByRole('table', { name: 'Record against opponent decks' });
      await user.click(within(table).getByRole('button', { name: 'Lifegain' }));
      expect(focusProps.last?.renderNameAction).toBe(action);
    });

    it('offers Rename beside the name, fetches again and opens the new name’s group', async () => {
      Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } },
        close: { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open'); } },
      });
      const posts: unknown[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init?: RequestInit) => {
          if (init?.method === 'POST') {
            posts.push(JSON.parse(String(init.body)));
            return new Response(
              JSON.stringify({ rename: { from: 'Azorius Control', to: 'Azorius Lifegain' }, renames: [], used_types: [], ready: true }),
            );
          }
          if (String(url).startsWith('/api/deck-renames?')) {
            return new Response(JSON.stringify({ renames: [], used_types: [], ready: true, games: 8 }));
          }
          return new Response(JSON.stringify({ types: ['Lifegain', 'Control'] }));
        }),
      );
      const onDeckRenamed = vi.fn();
      const user = userEvent.setup();
      const { rerender } = render(<OpponentsSection {...grouped()} filters={{ format: 'Ladder' }} onDeckRenamed={onDeckRenamed} />);
      const table = screen.getByRole('table', { name: 'Record against opponent decks' });
      await user.click(within(table).getByRole('button', { name: 'Azorius Control' }));
      await user.click(screen.getByRole('button', { name: 'Rename Azorius Control' }));

      const dialog = screen.getByRole('dialog', { name: 'Rename Azorius Control' });
      const box = within(dialog).getByRole('textbox', { name: 'Type' });
      expect(box).toHaveValue('Control');
      await user.clear(box);
      await user.type(box, 'Lifegain');
      await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
      await vi.waitFor(() => expect(onDeckRenamed).toHaveBeenCalledTimes(1));
      expect(posts).toEqual([{ from: 'Azorius Control', colors: 'WU', type: 'Lifegain' }]);
      // Until the page's data comes back, the view stays on the old name.
      expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Focus on Azorius Control');

      const renamedRows = GROUPED.map((item) =>
        item.opponent_deck === 'Azorius Control' ? { ...item, opponent_deck: 'Azorius Lifegain' } : item,
      );
      const renamedInfo = GROUPED_INFO.map((item) =>
        item.opponent_deck === 'Azorius Control'
          ? { ...item, opponent_deck: 'Azorius Lifegain', source: 'renamed', type: 'Lifegain', group: 'Lifegain' }
          : item,
      );
      rerender(
        <OpponentsSection
          {...props({ matchups: renamedRows, matchupDecks: renamedInfo })}
          filters={{ format: 'Ladder' }}
          onDeckRenamed={onDeckRenamed}
        />,
      );
      expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Focus on Lifegain');
      expect(focusProps.last?.names).toEqual(['Mono-White Lifegain', 'Azorius Lifegain', 'Orzhov Lifegain']);
    });

    it('offers no Rename to an older tracker, whose payload names no groups', async () => {
      const user = userEvent.setup();
      render(<OpponentsSection {...props()} onDeckRenamed={vi.fn()} />);
      const table = screen.getByRole('table', { name: 'Record against opponent decks' });
      await user.click(within(table).getByRole('button', { name: 'Mono-Red Aggro' }));
      expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Focus on Mono-Red Aggro');
      expect(screen.queryByRole('button', { name: /^Rename/ })).toBeNull();
    });

    it('offers no Rename beside a name the player set', async () => {
      const user = userEvent.setup();
      const info = GROUPED_INFO.map((item) => (item.opponent_deck === 'Azorius Control' ? { ...item, source: 'user' } : item));
      render(<OpponentsSection {...props({ matchups: GROUPED, matchupDecks: info })} onDeckRenamed={vi.fn()} />);
      const table = screen.getByRole('table', { name: 'Record against opponent decks' });
      await user.click(within(table).getByRole('button', { name: 'Azorius Control' }));
      expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Focus on Azorius Control');
      expect(screen.queryByRole('button', { name: /^Rename/ })).toBeNull();
    });

    it('offers no Rename without onDeckRenamed', async () => {
      const user = userEvent.setup();
      render(<OpponentsSection {...grouped()} />);
      const table = screen.getByRole('table', { name: 'Record against opponent decks' });
      await user.click(within(table).getByRole('button', { name: 'Azorius Control' }));
      expect(screen.queryByRole('button', { name: /^Rename/ })).toBeNull();
    });
  });
});
