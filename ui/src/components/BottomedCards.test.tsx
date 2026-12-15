import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { BottomedCards } from './BottomedCards';

const mulligans = [
  { mulligans: 0, games: 20, wins: 10, losses: 10, win_rate: 50 },
  { mulligans: 1, games: 5, wins: 2, losses: 3, win_rate: 40 },
  { mulligans: 2, games: 1, wins: 0, losses: 1, win_rate: 0 },
];
const cards = ['Duress', 'Swamp', 'Shock', 'Island'].map((display_name, index) => ({
  display_name, copies: index ? 1 : 2,
}));

it('shows recorded coverage and the first three names, then expands the full list', async () => {
  const user = userEvent.setup();
  render(<BottomedCards detail={{ mulligans, bottomed: { games: 4, cards } }} returnHash="#/deck/Test" />);
  expect(screen.getByText('Recorded in 4 of 6 mulligan games')).toBeVisible();
  expect(screen.getByText('Duress').closest('li')).toHaveTextContent('×2');
  expect(screen.getAllByRole('listitem')).toHaveLength(3);
  expect(screen.queryByText('Island')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Show all 4' }));
  expect(screen.getByText('Island')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Show fewer' }));
  expect(screen.queryByText('Island')).toBeNull();
});

it('leaves no empty ranking or extra controls when no choices were recorded', () => {
  const { container } = render(<BottomedCards detail={{ mulligans }} returnHash="#/deck/Test" />);
  expect(container).toBeEmptyDOMElement();
});
