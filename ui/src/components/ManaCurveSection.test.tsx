import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { manaCurve, type CurveCard, type CurveCost } from '../manaCurve';
import { ManaCurveSection } from './ManaCurveSection';

const COSTS: Record<string, CurveCost> = {
  'Moss Sprite': { mana_cost: '{G}', mana_value: 1 },
  'Quick Hex': { mana_cost: '{B}', mana_value: 1 },
  'Bog Hound': { mana_cost: '{1}{B}', mana_value: 2 },
  'Grove Pact': { mana_cost: '{1}{G}{G}', mana_value: 3 },
  'Old Colossus': { mana_cost: '{8}', mana_value: 8 },
};

const DECK: CurveCard[] = [
  { display_name: 'Moss Sprite', quantity: 4, type_category: 'Creature', deck_zone: 'deck' },
  { display_name: 'Quick Hex', quantity: 3, type_category: 'Instant', deck_zone: 'deck' },
  { display_name: 'Bog Hound', quantity: 4, type_category: 'Creature', deck_zone: 'deck' },
  { display_name: 'Grove Pact', quantity: 2, type_category: 'Sorcery', deck_zone: 'deck' },
  { display_name: 'Old Colossus', quantity: 1, type_category: 'Creature', deck_zone: 'deck' },
  { display_name: 'Mystery Card', quantity: 2, type_category: 'Instant', deck_zone: 'deck' },
  { display_name: 'Forest', quantity: 8, type_category: 'Land', deck_zone: 'deck' },
  { display_name: 'Swamp', quantity: 8, type_category: 'Land', deck_zone: 'deck' },
];

const curve = () => manaCurve(DECK, (name) => COSTS[name] ?? null);

describe('ManaCurveSection', () => {
  it('draws eight columns with their counts and mana values, the tiles and the colors', () => {
    render(<ManaCurveSection curve={curve()} />);
    const chart = screen.getByRole('list', { name: /Mana curve chart/ });
    const columns = within(chart).getAllByRole('button');
    expect(columns.map((column) => column.getAttribute('aria-label'))).toEqual([
      '0 mana',
      '1 mana',
      '2 mana',
      '3 mana',
      '4 mana',
      '5 mana',
      '6 mana',
      '7 or more mana',
    ]);
    // Counts over the bars (an empty column keeps its chip, with no count).
    expect(columns[1]).toHaveTextContent('71');
    expect(columns[0]).toHaveTextContent(/^0$/);
    expect(columns[7]).toHaveTextContent('17+');
    // The count axis: the tallest column holds 7 cards, so ticks 0 to 8 by twos.
    const axis = chart.parentElement!.querySelector('.mana-curve-axis')!;
    expect(axis).toHaveAttribute('aria-hidden', 'true');
    expect([...axis.querySelectorAll('.mana-curve-tick-label')].map((label) => label.textContent)).toEqual(['0', '2', '4', '6', '8']);
    expect(screen.getByText('Creatures (9)')).toBeInTheDocument();
    expect(screen.getByText('Other spells (5)')).toBeInTheDocument();
    expect(screen.getByText("Your deck's newest list · 16 nonland cards, lands left out.")).toBeInTheDocument();
    // (4 + 3 + 8 + 6 + 8) / 14
    expect(screen.getByText('Average cost').parentElement).toHaveTextContent('2.07');
    expect(screen.getByText('Lands').parentElement).toHaveTextContent('16 of 32');
    const colors = screen.getByRole('heading', { name: 'Colors your spells ask for' }).parentElement!;
    const rows = within(colors).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual(['Green8 symbols · 53%', 'Black7 symbols · 47%']);
    expect(screen.getByText('2 cards with no known cost are left out.')).toBeInTheDocument();
  });

  it('has a text alternative for the chart', () => {
    render(<ManaCurveSection curve={curve()} />);
    const list = screen.getByRole('list', { name: 'Mana curve' });
    expect(list).toHaveClass('visually-hidden');
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '0 mana: no cards',
      '1 mana: 7 cards (4 creatures, 3 other)',
      '2 mana: 4 cards (4 creatures, 0 other)',
      '3 mana: 2 cards (0 creatures, 2 other)',
      '4 mana: no cards',
      '5 mana: no cards',
      '6 mana: no cards',
      '7 or more mana: 1 card (1 creature, 0 other)',
    ]);
  });

  it('shows a column’s cards on focus', async () => {
    render(<ManaCurveSection curve={curve()} />);
    const column = screen.getByRole('button', { name: '1 mana' });
    await act(async () => {
      fireEvent.focus(column);
    });
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent('1 mana · 7 cards');
    expect(tip).toHaveTextContent('Creatures (4)');
    expect(within(tip).getByText('Moss Sprite')).toBeInTheDocument();
    expect(within(tip).getByText('Quick Hex')).toBeInTheDocument();
    // Each card's cost sits on its row.
    const rows = within(tip).getAllByRole('listitem');
    expect(rows.map((row) => row.querySelector('.mana-cost')?.getAttribute('aria-label'))).toEqual([
      'Mana cost {G}',
      'Mana cost {B}',
    ]);
  });

  it('says so when the deck has no list', () => {
    render(<ManaCurveSection curve={null} />);
    expect(screen.getByText('No deck list recorded for this deck yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: /Mana curve chart/ })).toBeNull();
  });
});
