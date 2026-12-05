import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { countColorOptions } from '../colorOptions';
import { ColorSelect } from './ColorSelect';

const OPTIONS = countColorOptions(['BG', 'BG', 'BG', 'UR', 'UR', 'G', 'W', 'WUBRG']);

function setup(value = '') {
  const onChange = vi.fn();
  render(<ColorSelect label="Deck colors" unit="deck" options={OPTIONS} value={value} onChange={onChange} />);
  return { onChange, user: userEvent.setup() };
}

const names = () =>
  within(screen.getByRole('listbox', { name: 'Deck colors' }))
    .queryAllByRole('option')
    .map((option) => option.getAttribute('aria-label') ?? option.textContent);

it('opens on a search box over the choices, most used first', async () => {
  const { user } = setup();
  await user.click(screen.getByRole('button', { name: 'Deck colors: Any colors' }));
  expect(screen.getByRole('searchbox', { name: 'Search deck colors' })).toHaveFocus();
  expect(names()).toEqual(['Any colors', 'Golgari, 3 decks', 'Izzet, 2 decks', '5c, 1 deck', 'Mono-Green, 1 deck', 'Mono-White, 1 deck']);
});

it('narrows by name or by a color, and says when nothing matches', async () => {
  const { user } = setup();
  await user.click(screen.getByRole('button', { name: 'Deck colors: Any colors' }));
  const search = screen.getByRole('searchbox', { name: 'Search deck colors' });
  await user.type(search, 'gol');
  expect(names()).toEqual(['Golgari, 3 decks']);
  await user.clear(search);
  // A color's name finds every combination that has it.
  await user.type(search, 'green');
  expect(names()).toEqual(['Golgari, 3 decks', '5c, 1 deck', 'Mono-Green, 1 deck']);
  await user.clear(search);
  await user.type(search, 'mono');
  expect(names()).toEqual(['Mono-Green, 1 deck', 'Mono-White, 1 deck']);
  await user.clear(search);
  await user.type(search, 'zzzz');
  expect(names()).toEqual([]);
  expect(screen.getByText('No colors match')).toBeInTheDocument();
});

it('takes the first match on Enter and starts fresh the next time it opens', async () => {
  const { user, onChange } = setup();
  const trigger = screen.getByRole('button', { name: 'Deck colors: Any colors' });
  await user.click(trigger);
  await user.type(screen.getByRole('searchbox', { name: 'Search deck colors' }), 'izz{Enter}');
  expect(onChange).toHaveBeenCalledWith('UR');
  expect(screen.queryByRole('listbox', { name: 'Deck colors' })).toBeNull();
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  expect(screen.getByRole('searchbox', { name: 'Search deck colors' })).toHaveValue('');
});

it('moves from the search box into the list with the arrow keys, and back', async () => {
  const { user, onChange } = setup();
  await user.click(screen.getByRole('button', { name: 'Deck colors: Any colors' }));
  await user.keyboard('{ArrowDown}');
  expect(screen.getByRole('option', { name: 'Any colors' })).toHaveFocus();
  await user.keyboard('{ArrowDown}');
  expect(screen.getByRole('option', { name: 'Golgari, 3 decks' })).toHaveFocus();
  await user.keyboard('{ArrowUp}{ArrowUp}');
  expect(screen.getByRole('searchbox', { name: 'Search deck colors' })).toHaveFocus();
  await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
  expect(onChange).toHaveBeenCalledWith('BG');
});

it('closes on Esc without choosing', async () => {
  const { user, onChange } = setup('BG');
  const trigger = screen.getByRole('button', { name: 'Deck colors: Golgari' });
  await user.click(trigger);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('listbox', { name: 'Deck colors' })).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
  expect(trigger).toHaveFocus();
});
