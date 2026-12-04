import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { GameOpeningHandRow } from '../api';
import { OpeningHandCards } from './OpeningHandCards';

function card(position: number, name: string, type: string, copy = 1): GameOpeningHandRow {
  return { display_name: name, type_category: type, hand_position: position, copy_number: copy };
}

const hand = [
  card(1, 'Mountain', 'Land'),
  card(2, 'Mountain', 'Land', 2),
  card(3, 'Shock', 'Instant'),
  card(4, 'Mouse Mentor', 'Creature'),
];

const images = Object.fromEntries(
  ['Mountain', 'Shock', 'Mouse Mentor'].map((name) => [
    name,
    `https://cards.scryfall.io/normal/front/a/b/${name.replace(' ', '-')}.jpg`,
  ]),
);

describe('the game page kept hand', () => {
  it('draws each card as its picture, in hand order, linked to its card page', () => {
    render(<OpeningHandCards cards={hand} images={images} label="Opening hand" />);

    const row = screen.getByRole('list', { name: 'Opening hand' });
    const pictures = within(row).getAllByRole('img');
    expect(pictures.map((picture) => picture.getAttribute('alt'))).toEqual([
      'Mountain',
      'Mountain',
      'Shock',
      'Mouse Mentor',
    ]);
    expect(pictures[2].getAttribute('src')).toBe('https://cards.scryfall.io/normal/front/a/b/Shock.jpg');
    const links = within(row).getAllByRole('link');
    expect(links).toHaveLength(4);
    expect(links[2].getAttribute('href')).toContain('Shock');
  });

  it('counts the hand by type above the cards, lands first', () => {
    render(<OpeningHandCards cards={hand} images={images} label="Kept hand" />);

    const summary = screen.getByRole('list', { name: 'Kept hand by type' });
    expect(within(summary).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '4 cards',
      '2 Lands',
      '1 Creature',
      '1 Instant',
    ]);
  });

  it('says so when no hand was saved', () => {
    render(<OpeningHandCards cards={[]} images={{}} label="Opening hand" />);

    expect(screen.getByText('No opening hand was saved for this game.')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });
});
