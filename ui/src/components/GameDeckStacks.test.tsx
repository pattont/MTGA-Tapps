import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { GameDeckCardRow } from '../api';
import type { CardManaInfo } from '../manaCosts';
import { gameSideboarding } from '../gameDeck';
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

  it('lays the sideboard out as a row of cards, each with its count and name under it', () => {
    render(<GameDeckStacks cards={deck} images={images} mana={mana} />);

    const side = screen.getByRole('region', { name: 'Sideboard (2)' });
    expect(within(side).getAllByRole('listitem')).toHaveLength(1);
    expect(within(side).getByRole('link', { name: '2 Charm, Instant' })).toBeInTheDocument();
    expect(side.querySelector('.game-deck-side-caption')?.textContent).toBe('2 Charm');
    expect(side.querySelector('.game-deck-column')).toBeNull();
  });

  it('shows what was boarded in and out as pills in game 2 or 3 of a Bo3', () => {
    const changes = {
      base_game_number: 1,
      deck_total: 60,
      base_deck_total: 60,
      lands: 24,
      base_lands: 24,
      cards: [
        { display_name: 'Shock', type_category: 'Instant', quantity: 4, delta: 0 },
        { display_name: 'Big Bolt', type_category: 'Instant', quantity: 28, delta: 2 },
      ],
      removed: [{ display_name: 'Charm', type_category: 'Instant', quantity: 0, delta: -2 }],
    };
    render(<GameDeckStacks cards={deck} boarding={gameSideboarding(2, undefined, changes)} images={images} mana={mana} />);

    expect(
      within(screen.getByRole('list', { name: 'Cards boarded in' })).getAllByRole('listitem').map((item) => item.textContent),
    ).toEqual(['+2 Big Bolt']);
    expect(
      within(screen.getByRole('list', { name: 'Cards boarded out' })).getAllByRole('listitem').map((item) => item.textContent),
    ).toEqual(['−2 Charm']);

    // One box of its own, above the count line, with the deck's size and lands.
    const box = screen.getByRole('region', { name: 'Sideboard changes' });
    expect(within(box).getByText('Sideboard changes from game 1')).toBeInTheDocument();
    expect(within(box).getByText('60 cards · 24 lands')).toBeInTheDocument();
    const countLine = screen.getByRole('list', { name: 'Your deck by type' });
    expect(box.compareDocumentPosition(countLine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says so when game 2 was played with the same deck, and shows no pills without a comparison', () => {
    const same = {
      base_game_number: 1,
      deck_total: 60,
      base_deck_total: 60,
      lands: 24,
      base_lands: 24,
      cards: [{ display_name: 'Shock', type_category: 'Instant', quantity: 4, delta: 0 }],
      removed: [],
    };
    const { unmount } = render(<GameDeckStacks cards={deck} boarding={gameSideboarding(2, undefined, same)} images={images} mana={mana} />);
    expect(screen.getByText('No cards changed from game 1.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Cards boarded in' })).toBeNull();
    unmount();

    render(<GameDeckStacks cards={deck} images={images} mana={mana} />);
    expect(screen.queryByText(/No cards changed/)).toBeNull();
    expect(screen.queryByRole('list', { name: 'Cards boarded in' })).toBeNull();
  });
});
