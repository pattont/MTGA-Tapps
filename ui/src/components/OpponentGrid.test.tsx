import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { cellTint, NOT_NAMED, type GridCell, type GridRow, type OpponentGridModel } from '../opponentGrid';
import { OpponentGrid } from './OpponentGrid';

const LONG_DECK = 'Mono-Black Skeleton Recursion With Every Graveyard Trick Ever';

function cell(wins: number, losses: number, games: number = wins + losses): GridCell {
  return { games, wins, losses };
}

function gridRow(label: string, total: GridCell, cells: Record<string, GridCell> = {}, extra: Partial<GridRow> = {}): GridRow {
  return {
    key: label,
    label,
    colors: '',
    source: null,
    names: [label],
    opensFocus: true,
    notNamed: false,
    games: total.games,
    total,
    cells,
    ...extra,
  };
}

function makeModel(rows: GridRow[], columns: string[] = ['Deck A', LONG_DECK]): OpponentGridModel {
  return {
    columns,
    rows,
    totalGames: rows.reduce((sum, row) => sum + row.games, 0),
    maxGames: rows.filter((row) => !row.notNamed).reduce((most, row) => Math.max(most, row.games), 0),
  };
}

const lifegain = gridRow('Lifegain', cell(10, 10), { 'Deck A': cell(4, 2), [LONG_DECK]: cell(1, 0) }, {
  colors: 'W',
  source: 'list',
});
const landfall = gridRow('Landfall', cell(3, 5), { 'Deck A': cell(1, 4) }, { colors: 'G', source: 'ai' });
const aggro = gridRow('Boros Aggro', cell(2, 2), {}, { colors: 'RW' });
const notNamed = gridRow(NOT_NAMED, cell(30, 30), { 'Deck A': cell(5, 5) }, {
  key: '\u0000not-named',
  opensFocus: false,
  notNamed: true,
});

const ROWS = [lifegain, landfall, aggro, notNamed];

function renderGrid(props: Partial<Parameters<typeof OpponentGrid>[0]> = {}) {
  const model = props.model ?? makeModel(ROWS);
  return render(
    <OpponentGrid caption="Opponent decks" rowHeader="Opponent deck" emptyText="Nothing here." {...props} model={model} />,
  );
}

function bodyRows(): HTMLElement[] {
  return within(screen.getAllByRole('rowgroup')[1]).getAllByRole('row');
}

function rowLabels(): string[] {
  return bodyRows().map((row) => within(row).getByRole('rowheader').querySelector('.opponent-grid-label-text')?.textContent ?? '');
}

describe('OpponentGrid', () => {
  afterEach(() => {
    sessionStorage.clear();
  });

  it('puts a header per deck after Faced and All your decks, the full name in a title', () => {
    renderGrid();
    const headers = screen.getAllByRole('columnheader').map((header) => header.textContent?.replace(/[↕↑↓]/g, '').trim());
    expect(headers).toEqual(['Opponent deck', 'Faced', 'All your decks', 'Deck A', LONG_DECK]);
    const longHeader = screen.getByRole('button', { name: LONG_DECK });
    expect(longHeader).toHaveAttribute('title', LONG_DECK);
    expect(longHeader.querySelector('.opponent-grid-deck-name')).toHaveTextContent(LONG_DECK);
  });

  it('shows the win rate over the record, brackets under 5 games and a dot for none', () => {
    renderGrid();
    const full = screen.getByTitle('Lifegain vs Deck A: 4–2 in 6 games');
    expect(full).toHaveTextContent('67%');
    expect(full).toHaveTextContent('4–2');
    expect(within(full).getByText('67%')).not.toHaveClass('low-sample');

    const low = screen.getByTitle(`Lifegain vs ${LONG_DECK}: 1–0 in 1 game`);
    expect(within(low).getByText('(100%)')).toHaveClass('low-sample');

    const total = screen.getByTitle('Lifegain vs All your decks: 10–10 in 20 games');
    expect(total).toHaveTextContent('50%');

    const empty = screen.getByTitle(`Landfall vs ${LONG_DECK}: no games`);
    expect(empty).toHaveTextContent('·');
  });

  it('tints a cell through --tint-tone classes and --tint-strength', () => {
    renderGrid();
    const win = screen.getByTitle('Lifegain vs Deck A: 4–2 in 6 games');
    expect(win).toHaveClass('tint-win');
    expect(win.style.getPropertyValue('--tint-strength')).toBe(String(cellTint(cell(4, 2)).strength));
    const loss = screen.getByTitle('Landfall vs Deck A: 1–4 in 5 games');
    expect(loss).toHaveClass('tint-loss');
    expect(loss.style.getPropertyValue('--tint-strength')).toBe(String(cellTint(cell(1, 4)).strength));
    const empty = screen.getByTitle(`Landfall vs ${LONG_DECK}: no games`);
    expect(empty).not.toHaveClass('tint-win');
    expect(empty).not.toHaveClass('tint-loss');
  });

  it('sorts by a header, reverses on a second click and keeps Not named last', async () => {
    const user = userEvent.setup();
    renderGrid();
    expect(screen.getByRole('columnheader', { name: /faced/i })).toHaveAttribute('aria-sort', 'descending');
    expect(rowLabels()).toEqual(['Lifegain', 'Landfall', 'Boros Aggro', NOT_NAMED]);

    await user.click(screen.getByRole('button', { name: 'Opponent deck' }));
    expect(screen.getByRole('columnheader', { name: /opponent deck/i })).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.getByRole('columnheader', { name: /faced/i })).toHaveAttribute('aria-sort', 'none');
    expect(rowLabels()).toEqual(['Boros Aggro', 'Landfall', 'Lifegain', NOT_NAMED]);

    await user.click(screen.getByRole('button', { name: 'Opponent deck' }));
    expect(screen.getByRole('columnheader', { name: /opponent deck/i })).toHaveAttribute('aria-sort', 'descending');
    expect(rowLabels()).toEqual(['Lifegain', 'Landfall', 'Boros Aggro', NOT_NAMED]);

    // A deck's column sorts by the games with that deck; rows without any go last.
    await user.click(screen.getByRole('button', { name: 'Deck A' }));
    expect(screen.getByRole('columnheader', { name: /deck a/i })).toHaveAttribute('aria-sort', 'descending');
    expect(rowLabels()).toEqual(['Lifegain', 'Landfall', 'Boros Aggro', NOT_NAMED]);
    await user.click(screen.getByRole('button', { name: 'Deck A' }));
    expect(screen.getByRole('columnheader', { name: /deck a/i })).toHaveAttribute('aria-sort', 'ascending');
    expect(rowLabels()).toEqual(['Landfall', 'Lifegain', 'Boros Aggro', NOT_NAMED]);
  });

  it('links the label and the filled cells of rows that open to the row page', () => {
    renderGrid({ rowHref: (row) => `#/matchup/${encodeURIComponent(row.label)}` });

    expect(screen.getByRole('link', { name: 'Lifegain' })).toHaveAttribute('href', '#/matchup/Lifegain');
    const filled = screen.getByTitle('Landfall vs Deck A: 1–4 in 5 games');
    expect(within(filled).getByRole('link')).toHaveAttribute('href', '#/matchup/Landfall');
    expect(within(screen.getByTitle('Landfall vs All your decks: 3–5 in 8 games')).getByRole('link')).toHaveAttribute(
      'href',
      '#/matchup/Landfall',
    );

    expect(within(screen.getByTitle(`Landfall vs ${LONG_DECK}: no games`)).queryByRole('link')).toBeNull();
    const notNamedRow = bodyRows().find((row) => row.textContent?.includes(NOT_NAMED));
    expect(notNamedRow).toBeDefined();
    expect(within(notNamedRow as HTMLElement).queryAllByRole('link')).toHaveLength(0);
    expect(within(notNamedRow as HTMLElement).queryAllByRole('button')).toHaveLength(0);
  });

  it('has no buttons but the headers, and no links, without rowHref', () => {
    renderGrid();
    const headerButtons = within(screen.getAllByRole('rowgroup')[0]).getAllByRole('button');
    expect(headerButtons).toHaveLength(5);
    expect(screen.getAllByRole('button')).toHaveLength(5);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('shows pips and the source tag beside the label', () => {
    renderGrid();
    const header = within(bodyRows()[0]).getByRole('rowheader');
    expect(within(header).getByRole('img', { name: 'Colors: W' })).toBeInTheDocument();
    expect(within(header).getByText('Meta list')).toHaveClass('opponent-grid-source');
    expect(within(bodyRows()[2]).getByRole('rowheader').querySelector('.opponent-grid-source')).toBeNull();
  });

  it('links the label when labelHref gives an address', () => {
    renderGrid({ labelHref: (row) => `#/games?colors=${row.colors}` });
    expect(screen.getByRole('link', { name: 'Lifegain' })).toHaveAttribute('href', '#/games?colors=W');
    // Not named is plain text whatever the callback returns.
    expect(screen.queryByRole('link', { name: NOT_NAMED })).toBeNull();
    expect(screen.getAllByRole('link')).toHaveLength(3);
  });

  it('keeps the label the one tab stop per row', () => {
    renderGrid({ rowHref: () => '#/matchup/x' });
    expect(screen.getByRole('link', { name: 'Lifegain' })).not.toHaveAttribute('tabindex');
    const filled = within(screen.getByTitle('Lifegain vs Deck A: 4–2 in 6 games')).getByRole('link');
    expect(filled).toHaveAttribute('tabindex', '-1');
  });

  it('keeps its sort and page under a memory key for the tab, and nothing without one', async () => {
    const user = userEvent.setup();
    const first = renderGrid({ memoryKey: 'test', pageSize: 2 });
    await user.click(screen.getByRole('button', { name: /^Opponent deck/ }));
    const firstPage = rowLabels();
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    const shown = rowLabels();
    expect(shown).not.toEqual(firstPage);
    first.unmount();

    renderGrid({ memoryKey: 'test', pageSize: 2 });
    expect(rowLabels()).toEqual(shown);
    expect(screen.getByRole('columnheader', { name: /opponent deck/i })).toHaveAttribute('aria-sort', 'ascending');
    cleanup();

    renderGrid({ pageSize: 2 });
    expect(screen.getByRole('columnheader', { name: /faced/i })).toHaveAttribute('aria-sort', 'descending');
    cleanup();
    // A stored page for another search or grouping starts again at page 1.
    renderGrid({ memoryKey: 'test', pageSize: 2, paginationKey: 'other' });
    expect(screen.getByRole('columnheader', { name: /opponent deck/i })).toHaveAttribute('aria-sort', 'ascending');
    expect(rowLabels()).toEqual(firstPage);
  });

  it('ignores an unreadable memory', () => {
    sessionStorage.setItem('tapps.opponentGrid:test', '{"sort":{"key":5},"pagination":null}');
    renderGrid({ memoryKey: 'test' });
    expect(screen.getByRole('columnheader', { name: /faced/i })).toHaveAttribute('aria-sort', 'descending');
  });

  it('falls back to the default sort when the sorted deck column leaves', async () => {
    const user = userEvent.setup();
    const { rerender } = renderGrid();
    await user.click(screen.getByRole('button', { name: 'Deck A' }));
    expect(screen.getByRole('columnheader', { name: /deck a/i })).toHaveAttribute('aria-sort', 'descending');
    expect(screen.getByRole('columnheader', { name: /faced/i })).toHaveAttribute('aria-sort', 'none');

    rerender(
      <OpponentGrid caption="Opponent decks" rowHeader="Opponent deck" emptyText="Nothing." model={makeModel(ROWS, [LONG_DECK])} />,
    );
    expect(screen.queryByRole('columnheader', { name: /deck a/i })).toBeNull();
    expect(screen.getByRole('columnheader', { name: /faced/i })).toHaveAttribute('aria-sort', 'descending');
    expect(rowLabels()).toEqual(['Lifegain', 'Landfall', 'Boros Aggro', NOT_NAMED]);
  });

  it('pages past pageSize and goes back to page 1 when paginationKey changes', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 15 }, (_, index) =>
      gridRow(`Deck ${String(index + 1).padStart(2, '0')}`, cell(20 - index, 0)),
    );
    const model = makeModel(many, []);
    const { rerender } = render(
      <OpponentGrid caption="Opponent decks" rowHeader="Opponent deck" emptyText="Nothing." model={model} paginationKey="a" />,
    );
    expect(bodyRows()).toHaveLength(12);
    await user.click(screen.getByRole('button', { name: 'Page 2' }));
    expect(bodyRows()).toHaveLength(3);
    expect(rowLabels()[0]).toBe('Deck 13');

    rerender(
      <OpponentGrid caption="Opponent decks" rowHeader="Opponent deck" emptyText="Nothing." model={model} paginationKey="a" />,
    );
    expect(bodyRows()).toHaveLength(3);
    rerender(
      <OpponentGrid caption="Opponent decks" rowHeader="Opponent deck" emptyText="Nothing." model={model} paginationKey="b" />,
    );
    expect(bodyRows()).toHaveLength(12);
    expect(rowLabels()[0]).toBe('Deck 01');
  });

  it('shows the faced count, its share and a bar scaled to the most faced named deck', () => {
    const model = { ...makeModel(ROWS), totalGames: 160, maxGames: 40 };
    renderGrid({ model });
    const faced = (label: string) =>
      bodyRows()
        .find((row) => within(row).getByRole('rowheader').textContent?.includes(label))
        ?.querySelector('.opponent-grid-faced') as HTMLElement;
    expect(faced('Lifegain')).toHaveTextContent('20');
    expect(faced('Lifegain')).toHaveTextContent('12.5%');
    expect((faced('Lifegain').querySelector('.opponent-grid-bar-fill') as HTMLElement).style.width).toBe('50%');
    expect((faced('Landfall').querySelector('.opponent-grid-bar-fill') as HTMLElement).style.width).toBe('20%');
    expect(faced(NOT_NAMED)).toHaveTextContent('37.5%');
    expect((faced(NOT_NAMED).querySelector('.opponent-grid-bar-fill') as HTMLElement).style.width).toBe('100%');
  });

  it('draws a full faced bar when the only row is Not named', () => {
    const notNamed = gridRow(NOT_NAMED, cell(3, 3), {}, { key: 'not-named', notNamed: true, opensFocus: false });
    renderGrid({ model: makeModel([notNamed]) });
    const faced = bodyRows()[0].querySelector('.opponent-grid-faced') as HTMLElement;
    expect(faced).toHaveTextContent('6');
    expect((faced.querySelector('.opponent-grid-bar-fill') as HTMLElement).style.width).toBe('100%');
  });

  it('shows only the filtered rows when rows is given', () => {
    renderGrid({ rows: [landfall] });
    expect(rowLabels()).toEqual(['Landfall']);
  });

  it('renders emptyText with no rows', () => {
    renderGrid({ rows: [] });
    expect(screen.getByText('Nothing here.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('counts the rows and games and explains the tint under the table', () => {
    const { rerender } = renderGrid();
    // Not named is not a deck: 3 named rows, every row's games.
    expect(screen.getByText('3 opponent decks · 92 games')).toBeInTheDocument();
    rerender(
      <OpponentGrid caption="Opponent decks" rowHeader="Opponent deck" emptyText="Nothing." model={makeModel(ROWS)} rows={[aggro]} />,
    );
    expect(screen.getByText('1 opponent deck · 4 games')).toBeInTheDocument();
    rerender(
      <OpponentGrid caption="Opponent colors" rowHeader="Opponent colors" emptyText="Nothing." model={makeModel(ROWS)} rows={[aggro]} />,
    );
    expect(screen.getByText('1 opponent colors · 4 games')).toBeInTheDocument();
    expect(screen.getByText('Color gets stronger with more games; under 5 the rate is in brackets.')).toBeInTheDocument();
  });

  it('takes the count line noun from rowNoun', () => {
    const noun = { one: 'opponent color', many: 'opponent colors' };
    const { rerender } = render(
      <OpponentGrid caption="Opponent colors" rowHeader="Opponent colors" emptyText="Nothing." model={makeModel(ROWS)} rows={[aggro]} rowNoun={noun} />,
    );
    expect(screen.getByText('1 opponent color · 4 games')).toBeInTheDocument();
    rerender(
      <OpponentGrid caption="Opponent colors" rowHeader="Opponent colors" emptyText="Nothing." model={makeModel(ROWS)} rowNoun={noun} />,
    );
    expect(screen.getByText('3 opponent colors · 92 games')).toBeInTheDocument();
  });
});
