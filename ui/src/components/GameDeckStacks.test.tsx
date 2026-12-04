import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { GameDeckCardRow } from '../api';
import type { CardManaInfo } from '../manaCosts';
import { GameDeckStacks } from './GameDeckStacks';

// No lookups in tests: a card without a local picture stays a name strip.
vi.mock('../ai/cardImages', () => ({
  useCardImage: (_name: string | null, local: string | null | undefined) => local ?? null,
}));

function card(
  name: string,
  type: string,
  quantity: number,
  zone: GameDeckCardRow['deck_zone'] = 'deck',
): GameDeckCardRow {
  return { display_name: name, type_category: type, quantity, deck_zone: zone };
}

const deck = [
  card('Mountain', 'Land', 24),
  card('Mouse Mentor', 'Creature', 4),
  card('Shock', 'Instant', 4),
  card('Big Bolt', 'Instant', 28),
  card('Charm', 'Instant', 2, 'sideboard'),
];

const mana = new Map<string, CardManaInfo | null>([
  ['Shock', { mana_cost: '{R}', cmc: 1 }],
  ['Big Bolt', { mana_cost: '{2}{R}', cmc: 3 }],
  ['Mouse Mentor', { mana_cost: '{R}{W}', cmc: 2 }],
  ['Mountain', { mana_cost: '', cmc: 0 }],
]);

const images = { Shock: 'https://cards.scryfall.io/normal/shock.jpg' };

describe('Your Deck on the game page', () => {
  it('counts the deck by type above the stacks, lands first', () => {
    render(<GameDeckStacks cards={deck} images={images} mana={mana} />);

    const summary = screen.getByRole('list', { name: 'Your deck by type' });
    expect(within(summary).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '60 cards',
      '24 Lands',
      '32 Instants',
      '4 Creatures',
    ]);
  });

  it('draws a stack per type with its count, and the sideboard after the lands', () => {
    render(<GameDeckStacks cards={deck} images={images} mana={mana} />);

    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
      'Creatures (4)',
      'Instants (32)',
      'Lands (24)',
      'Sideboard (2)',
    ]);
    const instants = screen.getByRole('region', { name: 'Instants (32)' });
    const links = within(instants).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('aria-label'))).toEqual([
      '4 Shock, Instant',
      '28 Big Bolt, Instant',
    ]);
    expect(links[0].getAttribute('href')).toContain('Shock');
  });

  it('shows a picture when one is known, else a strip with the name and cost', () => {
    const { container } = render(<GameDeckStacks cards={deck} images={images} mana={mana} />);

    const instants = screen.getByRole('region', { name: 'Instants (32)' });
    const [shock, bolt] = within(instants).getAllByRole('listitem');
    expect(shock.querySelector('img')?.getAttribute('src')).toBe(images.Shock);
    expect(shock.querySelector('.game-deck-count')?.textContent).toBe('4');
    expect(bolt.querySelector('img')).toBeNull();
    expect(bolt.querySelector('.game-deck-strip-name')?.textContent).toBe('Big Bolt');
    expect(bolt.querySelector('.mana-cost')?.getAttribute('aria-label')).toBe('Mana cost {2}{R}');
    // A land has no cost to show.
    const land = container.querySelector('.game-deck-group-land .game-deck-strip');
    expect(land?.querySelector('.mana-cost')).toBeNull();
  });

  it('says so when no decklist was saved', () => {
    render(<GameDeckStacks cards={[]} images={{}} mana={new Map()} />);

    expect(screen.getByText('No decklist was saved for this game.')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });
});
