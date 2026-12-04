import { describe, expect, it } from 'vitest';
import type { GameDeckCardRow } from './api';
import {
  MAX_STRIPS_PER_COLUMN,
  cardLabel,
  deckStacks,
  deckSummary,
  splitColumns,
  stackHeading,
  stackType,
} from './gameDeck';

function card(
  name: string,
  type: string,
  quantity = 1,
  zone: GameDeckCardRow['deck_zone'] = 'deck',
): GameDeckCardRow {
  return { display_name: name, type_category: type, quantity, deck_zone: zone };
}

const values: Record<string, number> = { Shock: 1, 'Mouse Mentor': 2, 'Big Bolt': 3, 'Small Bolt': 1, Charm: 2 };
const manaValue = (name: string) => values[name];

describe('Your Deck stacks', () => {
  it('groups the main deck by type, creatures first and lands last, each by mana value then name', () => {
    const stacks = deckStacks(
      [
        card('Mountain', 'Land', 20),
        card('Big Bolt', 'Instant', 2),
        card('Shock', 'Instant', 4),
        card('Small Bolt', 'Instant', 2),
        card('Mouse Mentor', 'Creature, Artifact', 4),
        card('Odd Thing', 'Kindred', 1),
      ],
      manaValue,
    );
    expect(stacks.main.map(stackHeading)).toEqual([
      'Creatures (4)',
      'Instants (8)',
      'Other (1)',
      'Lands (20)',
    ]);
    expect(stacks.main[1].columns[0].map((row) => row.display_name)).toEqual([
      'Shock',
      'Small Bolt',
      'Big Bolt',
    ]);
    expect(stacks.sideboard).toBeNull();
  });

  it('puts a card with no known mana value after the rest of its group', () => {
    const stacks = deckStacks([card('Unknown', 'Instant'), card('Big Bolt', 'Instant')], manaValue);
    expect(stacks.main[0].columns[0].map((row) => row.display_name)).toEqual(['Big Bolt', 'Unknown']);
  });

  it('shows the commander first and the sideboard apart, by type', () => {
    const stacks = deckStacks(
      [
        card('Test Commander', 'Creature', 1, 'commander'),
        card('Mountain', 'Land', 59),
        card('Charm', 'Instant', 2, 'sideboard'),
        card('Mouse Mentor', 'Creature', 1, 'sideboard'),
      ],
      manaValue,
    );
    expect(stacks.main.map(stackHeading)).toEqual(['Commander (1)', 'Lands (59)']);
    expect(stacks.sideboard && stackHeading(stacks.sideboard)).toBe('Sideboard (3)');
    expect(stacks.sideboard?.columns[0].map((row) => row.display_name)).toEqual(['Mouse Mentor', 'Charm']);
  });

  it('continues a long group in more columns, as even as they go', () => {
    const many = Array.from({ length: 18 }, (_, index) => index);
    expect(splitColumns(many).map((column) => column.length)).toEqual([9, 9]);
    expect(splitColumns(many.slice(0, MAX_STRIPS_PER_COLUMN))).toHaveLength(1);
    expect(splitColumns(Array.from({ length: 40 }, (_, index) => index)).map((c) => c.length)).toEqual([
      14, 14, 12,
    ]);
    expect(splitColumns([])).toEqual([]);
  });

  it('counts the deck by type, lands first, commander in and sideboard out', () => {
    expect(
      deckSummary([
        card('Test Commander', 'Creature', 1, 'commander'),
        card('Mountain', 'Land', 36),
        card('Mouse Mentor', 'Creature', 40),
        card('Shock', 'Instant', 23),
        card('Charm', 'Instant', 15, 'sideboard'),
      ]),
    ).toEqual({
      size: '100 cards',
      types: [
        { type: 'Land', count: 36 },
        { type: 'Creature', count: 41 },
        { type: 'Instant', count: 23 },
      ],
    });
  });

  it('names a card with its count and type', () => {
    expect(cardLabel(card('Shock', 'Instant', 4))).toBe('4 Shock, Instant');
    expect(cardLabel(card('Mouse Mentor', 'Creature, Artifact', 1))).toBe('1 Mouse Mentor, Creature');
    expect(stackType('Kindred')).toBe('Other');
    expect(stackType(null)).toBe('Other');
  });
});
