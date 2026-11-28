import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { MatchupRow } from '../api';
import { MatchupsTable } from './MatchupsTable';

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

function headers(): string[] {
  return screen.getAllByRole('columnheader').map((cell) => cell.textContent?.replace(/[↑↓↕]/g, '').trim() ?? '');
}

function bodyRows(): HTMLElement[] {
  const table = screen.getByRole('table');
  return within(table).getAllByRole('row').slice(1);
}

function firstCells(): string[] {
  return bodyRows().map((tr) => within(tr).getAllByRole('cell')[0].textContent ?? '');
}

describe('MatchupsTable', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('shows the empty state with no rows', () => {
    render(<MatchupsTable rows={[]} expandable />);
    expect(screen.getByText('No constructed games in view.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows the empty state when every row is in an older shape', () => {
    const old = { deck_name: 'Boros Mouse', opponent_archetype: 'Aggro', games: 3, wins: 1, losses: 2 };
    render(<MatchupsTable rows={[old as unknown as MatchupRow]} expandable />);
    expect(screen.getByText('No constructed games in view.')).toBeInTheDocument();
  });

  it('leaves out the Bo3 columns when no game was Bo3', () => {
    render(<MatchupsTable rows={BO1_ROWS} expandable={false} />);
    expect(headers()).toEqual(['Opponent deck', 'Games', 'Record', 'Win rate']);
  });

  it('shows the Bo3 columns when any game was Bo3', () => {
    render(
      <MatchupsTable
        rows={[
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
        ]}
        expandable={false}
      />,
    );
    expect(headers()).toEqual(['Opponent deck', 'Games', 'Record', 'Win rate', 'Game 1', 'Games 2-3']);
    const auras = bodyRows().find((tr) => tr.textContent?.includes('Mono-White Auras'));
    const cells = within(auras!).getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells).toEqual(['Mono-White Auras', '11', '4–7', '36%', '40%', '33%']);
  });

  it('orders by games, prints records and rates, and keeps Not named last', () => {
    render(<MatchupsTable rows={BO1_ROWS} expandable={false} />);
    expect(firstCells()).toEqual(['Mono-Green Landfall', 'Orzhov Sacrifice', 'Not named']);
    const cells = within(bodyRows()[0]).getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells).toEqual(['Mono-Green Landfall', '14', '9–5', '64%']);
  });

  it('brackets a rate over fewer than five decided games and marks it faint', () => {
    render(<MatchupsTable rows={BO1_ROWS} expandable={false} />);
    const rate = screen.getByText('(67%)');
    expect(rate).toHaveClass('low-sample');
    expect(rate).toHaveAttribute('title', 'Fewer than 5 games');
    expect(screen.getByText('64%')).not.toHaveClass('low-sample');
  });

  it('shows a dash for a rate with no decided games', () => {
    render(<MatchupsTable rows={[row({ games: 1 })]} expandable={false} />);
    const cells = within(bodyRows()[0]).getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells).toEqual(['Mono-Green Landfall', '1', '0–0', '—']);
  });

  it('keeps Not named and undecided groups last when sorting by win rate', () => {
    render(
      <MatchupsTable
        rows={[...BO1_ROWS, row({ opponent_deck: 'Azorius Control', games: 2 })]}
        expandable={false}
      />,
    );
    const winRate = screen.getByRole('button', { name: /Win rate/ });
    fireEvent.click(winRate);
    expect(firstCells()).toEqual(['Mono-Green Landfall', 'Orzhov Sacrifice', 'Azorius Control', 'Not named']);
    fireEvent.click(winRate);
    expect(firstCells()).toEqual(['Orzhov Sacrifice', 'Mono-Green Landfall', 'Azorius Control', 'Not named']);
  });

  it('keeps Not named last when sorting by games ascending', () => {
    render(<MatchupsTable rows={BO1_ROWS} expandable={false} />);
    fireEvent.click(screen.getByRole('button', { name: /Games/ }));
    expect(firstCells()).toEqual(['Orzhov Sacrifice', 'Mono-Green Landfall', 'Not named']);
  });

  it('searches the opponent deck names', () => {
    render(<MatchupsTable rows={BO1_ROWS} expandable={false} />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search opponent decks' }), {
      target: { value: 'orzhov' },
    });
    expect(firstCells()).toEqual(['Orzhov Sacrifice']);
  });

  it('says so when a search matches no opponent deck', () => {
    render(<MatchupsTable rows={BO1_ROWS} expandable={false} />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search opponent decks' }), {
      target: { value: 'no such deck' },
    });
    expect(screen.getByText('No opponent decks match.')).toBeInTheDocument();
    expect(screen.queryByText('No rows yet.')).not.toBeInTheDocument();
    // The search box stays, so the search can be changed.
    expect(screen.getByRole('searchbox', { name: 'Search opponent decks' })).toHaveValue('no such deck');
  });

  it('sums a group of several decks on its top line, and names its expander', () => {
    render(
      <MatchupsTable
        rows={[
          row({ deck_name: 'Boros Mouse', games: 4, wins: 3, losses: 1 }),
          row({ deck_name: 'Dimir Tempo', games: 10, wins: 6, losses: 4 }),
        ]}
        expandable
      />,
    );
    expect(within(bodyRows()[0]).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      'Mono-Green Landfall',
      '14',
      '9–5',
      '64%',
    ]);
    const open = within(bodyRows()[0]).getByRole('button', { name: 'Show your decks' });
    fireEvent.click(open);
    expect(within(bodyRows()[0]).getByRole('button', { name: 'Hide your decks' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('pages ten groups at a time', () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      row({ opponent_deck: `Deck ${index + 1}`, games: 20 - index, wins: 1, losses: 1 }),
    );
    render(<MatchupsTable rows={many} expandable={false} />);
    expect(bodyRows()).toHaveLength(10);
  });

  it('opens a group to its own decks, most games first, when expandable', () => {
    render(
      <MatchupsTable
        rows={[
          row({ deck_name: 'Boros Mouse', games: 4, wins: 3, losses: 1 }),
          row({ deck_name: 'Dimir Tempo', games: 10, wins: 6, losses: 4 }),
          row({ deck_name: 'Dimir Tempo', opponent_deck: null, games: 5, wins: 2, losses: 3 }),
        ]}
        expandable
      />,
    );
    expect(bodyRows()).toHaveLength(2);
    expect(within(bodyRows()[0]).getAllByRole('cell')[0].textContent).toBe('Mono-Green Landfall');
    fireEvent.click(within(bodyRows()[0]).getByRole('button', { expanded: false }));
    const rows = bodyRows();
    expect(rows).toHaveLength(4);
    expect(rows[1]).toHaveClass('table-subrow');
    expect(within(rows[1]).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      'Dimir Tempo',
      '10',
      '6–4',
      '60%',
    ]);
    expect(within(rows[2]).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      'Boros Mouse',
      '4',
      '3–1',
      '(75%)',
    ]);
    expect(within(rows[1]).getByRole('link', { name: 'Dimir Tempo' })).toHaveAttribute(
      'href',
      expect.stringContaining('Dimir'),
    );
  });

  it('has no expanders on the deck page', () => {
    render(<MatchupsTable rows={BO1_ROWS} expandable={false} />);
    expect(screen.queryByRole('button', { expanded: false })).not.toBeInTheDocument();
  });
});
