import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchupDeckInfo, MatchupRow, SnapshotFilters } from '../api';
import type { MatchupFocusProps } from './MatchupFocus';
import { MatchupsTable } from './MatchupsTable';

const focusProps = vi.hoisted(() => ({ last: null as MatchupFocusProps | null }));

// The focus view fetches; here it only has to show what it was given.
vi.mock('./MatchupFocus', () => ({
  MatchupFocus: (props: MatchupFocusProps) => {
    focusProps.last = props;
    return (
      <div data-testid="matchup-focus">
        <p>Focus on {props.opponentDeck}</p>
        <p>Names: {(props.names ?? []).join(', ')}</p>
        {props.renderNameAction?.((props.names ?? [props.opponentDeck])[0], 6)}
        <button type="button" onClick={props.onClose}>
          Close focus
        </button>
      </div>
    );
  },
}));

function row(overrides: Partial<MatchupRow>): MatchupRow {
  return {
    deck_name: 'Boros Mouse',
    opponent_deck: 'Mono-Green Landfall',
    games: 0,
    wins: 0,
    losses: 0,
    win_rate: null,
    g1_wins: 0,
    g1_losses: 0,
    later_wins: 0,
    later_losses: 0,
    ...overrides,
  };
}

const BO1_ROWS: MatchupRow[] = [
  row({ opponent_deck: 'Mono-Green Landfall', games: 14, wins: 9, losses: 5, win_rate: 64.3 }),
  row({ opponent_deck: 'Orzhov Sacrifice', games: 3, wins: 2, losses: 1, win_rate: 66.7 }),
  row({ opponent_deck: null, games: 41, wins: 22, losses: 19, win_rate: 53.7 }),
];

const INFO: MatchupDeckInfo[] = [
  { opponent_deck: 'Mono-Green Landfall', colors: 'G', source: 'list' },
  { opponent_deck: 'Orzhov Sacrifice', colors: 'WB', source: 'ai' },
];

const FILTERS: SnapshotFilters = { days: 30, deck: 'Boros Mouse' };

function renderTable(rows: MatchupRow[]) {
  return render(<MatchupsTable rows={rows} info={INFO} filters={FILTERS} />);
}

function headers(): string[] {
  return screen.getAllByRole('columnheader').map((cell) => cell.textContent?.replace(/[↑↓↕]/g, '').trim() ?? '');
}

function bodyRows(): HTMLElement[] {
  const table = screen.getByRole('table');
  return within(table).getAllByRole('row').slice(1);
}

function cellsOf(tr: HTMLElement): HTMLElement[] {
  return within(tr).getAllByRole('cell');
}

/** The opponent deck name on each row, without its name tag. */
function names(): string[] {
  return bodyRows().map((tr) => cellsOf(tr)[0].querySelector('.opponent-grid-label-text')?.textContent ?? '');
}

/** Every cell's text after the label (faced count, record, rates). */
function numbers(tr: HTMLElement): string[] {
  return cellsOf(tr)
    .slice(1)
    .map((cell) => cell.textContent ?? '');
}

function barWidth(cell: HTMLElement, selector: string): string {
  return (cell.querySelector(selector) as HTMLElement | null)?.style.width ?? '';
}

describe('MatchupsTable', () => {
  beforeEach(() => {
    sessionStorage.clear();
    focusProps.last = null;
  });

  it('shows the empty state with no rows', () => {
    renderTable([]);
    expect(screen.getByText('No constructed games in view.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows the empty state when every row is in an older shape', () => {
    const old = { deck_name: 'Boros Mouse', opponent_archetype: 'Aggro', games: 3, wins: 1, losses: 2 };
    renderTable([old as unknown as MatchupRow]);
    expect(screen.getByText('No constructed games in view.')).toBeInTheDocument();
  });

  it('leaves out the Bo3 columns when no game was Bo3', () => {
    renderTable(BO1_ROWS);
    expect(headers()).toEqual(['Opponent deck', 'Faced', 'Record', 'Win rate']);
  });

  it('shows the Bo3 columns when any game was Bo3', () => {
    renderTable([
      row({
        opponent_deck: 'Mono-White Auras',
        games: 11,
        wins: 4,
        losses: 7,
        g1_wins: 2,
        g1_losses: 3,
        later_wins: 2,
        later_losses: 4,
      }),
      ...BO1_ROWS,
    ]);
    expect(headers()).toEqual(['Opponent deck', 'Faced', 'Record', 'Win rate', 'Game 1', 'Games 2–3']);
    const auras = bodyRows().find((tr) => tr.textContent?.includes('Mono-White Auras'));
    expect(numbers(auras!)).toEqual(['11', '4–7', '36%', '40%', '33%']);
  });

  it('shows pips and the name tag from info on each named row', () => {
    renderTable(BO1_ROWS);
    const [landfall, orzhov, notNamed] = bodyRows().map((tr) => cellsOf(tr)[0]);
    expect(landfall.querySelector('.color-pips')).not.toBeNull();
    expect(within(landfall).getByText('Meta list')).toHaveClass('opponent-grid-source', 'opponent-grid-source-list');
    expect(orzhov.querySelector('.color-pips')).not.toBeNull();
    expect(within(orzhov).getByText('Deck AI')).toHaveClass('opponent-grid-source');
    expect(within(orzhov).getByText('Deck AI')).not.toHaveClass('opponent-grid-source-list');
    expect(notNamed.querySelector('.color-pips')).toBeNull();
    expect(notNamed.querySelector('.opponent-grid-source')).toBeNull();
  });

  it('shows no pips or tag for a deck missing from info', () => {
    render(<MatchupsTable rows={BO1_ROWS} filters={FILTERS} />);
    expect(document.querySelector('.color-pips')).toBeNull();
    expect(document.querySelector('.opponent-grid-source')).toBeNull();
    expect(names()).toEqual(['Mono-Green Landfall', 'Orzhov Sacrifice', 'Not named']);
  });

  it('draws a faced bar beside the count, scaled to the most played named deck', () => {
    renderTable(BO1_ROWS);
    const faced = bodyRows().map((tr) => cellsOf(tr)[1]);
    expect(faced.map((cell) => cell.textContent)).toEqual(['14', '3', '41']);
    expect(barWidth(faced[0], '.opponent-grid-bar-fill')).toBe('100%');
    expect(barWidth(faced[1], '.opponent-grid-bar-fill')).toBe(`${(100 * 3) / 14}%`);
    // "Not named" has more games than any deck; its bar stops at full.
    expect(barWidth(faced[2], '.opponent-grid-bar-fill')).toBe('100%');
    expect(faced[0].querySelector('.opponent-grid-bar')).toHaveAttribute('aria-hidden', 'true');
  });

  it('draws a full faced bar when every row is Not named', () => {
    renderTable([row({ opponent_deck: null, games: 6, wins: 3, losses: 3 })]);
    const faced = cellsOf(bodyRows()[0])[1];
    expect(faced).toHaveTextContent('6');
    expect(barWidth(faced, '.opponent-grid-bar-fill')).toBe('100%');
  });

  it('draws a win/loss bar beside the record', () => {
    renderTable(BO1_ROWS);
    const record = cellsOf(bodyRows()[0])[2];
    expect(record).toHaveTextContent('9–5');
    expect(record.querySelector('.win-rate-track')).toHaveAttribute('aria-hidden', 'true');
    expect(barWidth(record, '.win-rate-fill')).toBe(`${(100 * 9) / 14}%`);
  });

  it('draws no win/loss bar without decided games', () => {
    renderTable([row({ games: 1 })]);
    const record = cellsOf(bodyRows()[0])[2];
    expect(record).toHaveTextContent('0–0');
    expect(record.querySelector('.win-rate-track')).toBeNull();
  });

  it('orders by games, prints records and rates, and keeps Not named last', () => {
    renderTable(BO1_ROWS);
    expect(names()).toEqual(['Mono-Green Landfall', 'Orzhov Sacrifice', 'Not named']);
    expect(numbers(bodyRows()[0])).toEqual(['14', '9–5', '64%']);
  });

  it('brackets a rate over fewer than five decided games and marks it faint', () => {
    renderTable(BO1_ROWS);
    const rate = screen.getByText('(67%)');
    expect(rate).toHaveClass('low-sample');
    expect(rate).toHaveAttribute('title', 'Fewer than 5 games');
    expect(screen.getByText('64%')).not.toHaveClass('low-sample');
  });

  it('shows a dash for a rate with no decided games', () => {
    renderTable([row({ games: 1 })]);
    expect(numbers(bodyRows()[0])).toEqual(['1', '0–0', '—']);
  });

  it('keeps Not named and undecided groups last when sorting by win rate', () => {
    renderTable([...BO1_ROWS, row({ opponent_deck: 'Azorius Control', games: 2 })]);
    const winRate = screen.getByRole('button', { name: /Win rate/ });
    fireEvent.click(winRate);
    expect(names()).toEqual(['Mono-Green Landfall', 'Orzhov Sacrifice', 'Azorius Control', 'Not named']);
    fireEvent.click(winRate);
    expect(names()).toEqual(['Orzhov Sacrifice', 'Mono-Green Landfall', 'Azorius Control', 'Not named']);
  });

  it('keeps Not named last when sorting by games ascending', () => {
    renderTable(BO1_ROWS);
    fireEvent.click(screen.getByRole('button', { name: /Faced/ }));
    expect(names()).toEqual(['Orzhov Sacrifice', 'Mono-Green Landfall', 'Not named']);
  });

  it('searches the opponent deck names', () => {
    renderTable(BO1_ROWS);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search opponent decks' }), {
      target: { value: 'orzhov' },
    });
    expect(names()).toEqual(['Orzhov Sacrifice']);
  });

  it('leaves Not named out while searching, even when the text matches', () => {
    renderTable(BO1_ROWS);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search opponent decks' }), {
      target: { value: 'a' },
    });
    expect(names()).toEqual(['Mono-Green Landfall', 'Orzhov Sacrifice']);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search opponent decks' }), {
      target: { value: '' },
    });
    expect(names()).toEqual(['Mono-Green Landfall', 'Orzhov Sacrifice', 'Not named']);
  });

  it('says so when a search matches no opponent deck', () => {
    renderTable(BO1_ROWS);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search opponent decks' }), {
      target: { value: 'no such deck' },
    });
    expect(screen.getByText('No opponent decks match.')).toBeInTheDocument();
    expect(screen.queryByText('No rows yet.')).not.toBeInTheDocument();
    // The search box stays, so the search can be changed.
    expect(screen.getByRole('searchbox', { name: 'Search opponent decks' })).toHaveValue('no such deck');
  });

  it('pages ten opponent decks at a time', () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      row({ opponent_deck: `Deck ${index + 1}`, games: 20 - index, wins: 1, losses: 1 }),
    );
    renderTable(many);
    expect(bodyRows()).toHaveLength(10);
  });

  it('has no expanders', () => {
    renderTable(BO1_ROWS);
    expect(screen.queryByRole('button', { expanded: false })).not.toBeInTheDocument();
  });

  it('opens a named deck in the focus view with the filters and no own decks', () => {
    renderTable(BO1_ROWS);
    fireEvent.click(screen.getByRole('button', { name: 'Mono-Green Landfall' }));
    expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Focus on Mono-Green Landfall');
    expect(focusProps.last?.filters).toEqual(FILTERS);
    expect(focusProps.last?.info).toEqual(INFO[0]);
    expect(focusProps.last?.ownDecks).toBeUndefined();
    // The table and its search give way to the focus view.
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox', { name: 'Search opponent decks' })).not.toBeInTheDocument();
  });

  it('gives Not named no button', () => {
    renderTable(BO1_ROWS);
    const notNamed = cellsOf(bodyRows()[2])[0];
    expect(within(notNamed).queryByRole('button')).toBeNull();
    expect(notNamed).toHaveTextContent('Not named');
  });

  it('returns to the table, with its sort, when the focus view closes', () => {
    renderTable(BO1_ROWS);
    fireEvent.click(screen.getByRole('button', { name: /Faced/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Orzhov Sacrifice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close focus' }));
    expect(screen.queryByTestId('matchup-focus')).not.toBeInTheDocument();
    expect(names()).toEqual(['Orzhov Sacrifice', 'Mono-Green Landfall', 'Not named']);
    expect(screen.getByRole('button', { name: 'Orzhov Sacrifice' })).toHaveFocus();
  });

  it('goes back to the table when the focused deck leaves the rows', () => {
    const { rerender } = renderTable(BO1_ROWS);
    fireEvent.click(screen.getByRole('button', { name: 'Orzhov Sacrifice' }));
    expect(screen.getByTestId('matchup-focus')).toBeInTheDocument();
    rerender(<MatchupsTable rows={[BO1_ROWS[0], BO1_ROWS[2]]} info={INFO} filters={FILTERS} />);
    expect(screen.queryByTestId('matchup-focus')).not.toBeInTheDocument();
    expect(names()).toEqual(['Mono-Green Landfall', 'Not named']);
  });

  describe('grouping by archetype', () => {
    const GROUPING_KEY = 'tapps.overview.opponentsGrouping';
    const GROUPED_ROWS: MatchupRow[] = [
      row({ opponent_deck: 'Mono-White Lifegain', games: 5, wins: 3, losses: 2 }),
      row({ opponent_deck: 'Orzhov Lifegain', games: 4, wins: 1, losses: 3 }),
      row({ opponent_deck: 'Azorius Control', games: 6, wins: 2, losses: 4 }),
      row({ opponent_deck: 'Dimir Control', games: 2, wins: 2, losses: 0 }),
      row({ opponent_deck: null, games: 3, wins: 1, losses: 1 }),
    ];
    const GROUPED_INFO: MatchupDeckInfo[] = [
      { opponent_deck: 'Mono-White Lifegain', colors: 'W', source: 'rule', type: 'Lifegain', group: 'Lifegain' },
      { opponent_deck: 'Orzhov Lifegain', colors: 'WB', source: 'rule', type: 'Lifegain', group: 'Lifegain' },
      { opponent_deck: 'Azorius Control', colors: 'WU', source: 'list', type: 'Control', group: 'Azorius Control' },
      { opponent_deck: 'Dimir Control', colors: 'UB', source: 'ai', type: 'Control', group: 'Dimir Control' },
    ];

    function renderGrouped() {
      return render(<MatchupsTable rows={GROUPED_ROWS} info={GROUPED_INFO} filters={FILTERS} />);
    }

    function groupingButton(name: string) {
      return within(screen.getByRole('group', { name: 'Group opponent decks' })).getByRole('button', { name });
    }

    afterEach(() => {
      vi.unstubAllGlobals();
      localStorage.clear();
    });

    it('lists one line per archetype, summed, and exact names from the switch', () => {
      renderGrouped();
      expect(names()).toEqual(['Lifegain', 'Azorius Control', 'Dimir Control', 'Not named']);
      expect(numbers(bodyRows()[0])).toEqual(['9', '4–5', '44%']);
      // Every name in the group shares its source, so the tag shows; the pips are the most faced name's.
      expect(within(cellsOf(bodyRows()[0])[0]).getByText('Archetype')).toBeInTheDocument();
      expect(within(cellsOf(bodyRows()[0])[0]).getByRole('img', { name: 'Colors: W' })).toBeInTheDocument();

      fireEvent.click(groupingButton('Exact name'));
      expect(names()).toEqual(['Azorius Control', 'Mono-White Lifegain', 'Orzhov Lifegain', 'Dimir Control', 'Not named']);
      expect(localStorage.getItem(GROUPING_KEY)).toBe('exact');
    });

    it('shares the stored choice with the Overview', () => {
      localStorage.setItem(GROUPING_KEY, 'exact');
      renderGrouped();
      expect(groupingButton('Exact name')).toHaveAttribute('aria-pressed', 'true');
      expect(names()[0]).toBe('Azorius Control');
      expect(names()).toContain('Orzhov Lifegain');
    });

    it('groups when storage throws', () => {
      vi.stubGlobal('localStorage', {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
      });
      renderGrouped();
      expect(names()[0]).toBe('Lifegain');
      fireEvent.click(groupingButton('Exact name'));
      expect(names()[0]).toBe('Azorius Control');
    });

    it('has no switch when the payload names no groups', () => {
      renderTable(BO1_ROWS);
      expect(screen.queryByRole('group', { name: 'Group opponent decks' })).toBeNull();
    });

    it('finds a group by any name in it', () => {
      renderGrouped();
      fireEvent.change(screen.getByRole('searchbox', { name: 'Search opponent decks' }), { target: { value: 'orzhov' } });
      expect(names()).toEqual(['Lifegain']);
    });

    it('opens a group in the focus view with every name in it', () => {
      const action = vi.fn(() => null);
      render(<MatchupsTable rows={GROUPED_ROWS} info={GROUPED_INFO} filters={FILTERS} renderNameAction={action} />);
      fireEvent.click(screen.getByRole('button', { name: 'Lifegain' }));
      expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Focus on Lifegain');
      expect(focusProps.last?.names).toEqual(['Mono-White Lifegain', 'Orzhov Lifegain']);
      expect(focusProps.last?.info).toEqual({ opponent_deck: 'Lifegain', colors: 'W', source: 'rule' });
      expect(focusProps.last?.ownDecks).toBeUndefined();
      expect(focusProps.last?.renderNameAction).toBe(action);
    });

    it('renames from the focus view, fetches again and opens the new name’s line', async () => {
      Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } },
        close: { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open'); } },
      });
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init?: RequestInit) =>
          init?.method === 'POST'
            ? new Response(
                JSON.stringify({ rename: { from: 'Dimir Control', to: 'Dimir Lifegain' }, renames: [], used_types: [], ready: true }),
              )
            : new Response(JSON.stringify({ renames: [], used_types: [], ready: true, types: [] })),
        ),
      );
      const onDeckRenamed = vi.fn();
      const user = userEvent.setup();
      const { rerender } = render(
        <MatchupsTable rows={GROUPED_ROWS} info={GROUPED_INFO} filters={FILTERS} onDeckRenamed={onDeckRenamed} />,
      );
      await user.click(screen.getByRole('button', { name: 'Dimir Control' }));
      await user.click(screen.getByRole('button', { name: 'Rename Dimir Control' }));
      const dialog = screen.getByRole('dialog', { name: 'Rename Dimir Control' });
      const box = within(dialog).getByRole('textbox', { name: 'Type' });
      await user.clear(box);
      await user.type(box, 'Lifegain');
      await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
      await vi.waitFor(() => expect(onDeckRenamed).toHaveBeenCalledTimes(1));

      rerender(
        <MatchupsTable
          rows={GROUPED_ROWS.map((item) => (item.opponent_deck === 'Dimir Control' ? { ...item, opponent_deck: 'Dimir Lifegain' } : item))}
          info={GROUPED_INFO.map((item) =>
            item.opponent_deck === 'Dimir Control'
              ? { ...item, opponent_deck: 'Dimir Lifegain', source: 'renamed', type: 'Lifegain', group: 'Lifegain' }
              : item,
          )}
          filters={FILTERS}
          onDeckRenamed={onDeckRenamed}
        />,
      );
      expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Focus on Lifegain');
      expect(focusProps.last?.names).toContain('Dimir Lifegain');
    });

    it('offers no Rename beside a name the player set', async () => {
      const user = userEvent.setup();
      render(
        <MatchupsTable
          rows={GROUPED_ROWS}
          info={GROUPED_INFO.map((item) => (item.opponent_deck === 'Dimir Control' ? { ...item, source: 'user' } : item))}
          filters={FILTERS}
          onDeckRenamed={vi.fn()}
        />,
      );
      await user.click(screen.getByRole('button', { name: 'Dimir Control' }));
      expect(screen.getByTestId('matchup-focus')).toHaveTextContent('Focus on Dimir Control');
      expect(screen.queryByRole('button', { name: /^Rename/ })).toBeNull();
    });
  });
});
