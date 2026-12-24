import { describe, expect, it } from 'vitest';
import type { GameDeckCardRow } from './api';
import {
  cardLabel,
  deckStacks,
  deckSummary,
  deckSwaps,
  gameSideboarding,
  MAX_STRIPS_PER_COLUMN,
  sideboardRows,
  splitColumns,
  stackHeading,
  stackType,
  swapText,
  swapTotalsText,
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

describe('what was boarded in and out', () => {
  const change = (name: string, quantity: number, delta: number) => ({
    display_name: name,
    type_category: 'Instant',
    quantity,
    delta,
  });
  const changes = {
    base_game_number: 1,
    deck_total: 60,
    base_deck_total: 60,
    lands: 24,
    base_lands: 24,
    cards: [change('Shock', 4, 0), change('Negate', 2, 2), change('Duress', 1, 1), change('Opt', 2, -2)],
    removed: [change('Spell Pierce', 0, -1)],
  };

  it('has no comparison for game 1 or a Bo1 game', () => {
    expect(deckSwaps(null)).toBeNull();
    expect(deckSwaps(undefined)).toBeNull();
  });

  it('shows the Game 3 swaps even when they restore the original list', () => {
    const reverted = { in: [{ name: 'Opt', quantity: 2 }], out: [{ name: 'Negate', quantity: 2 }] };
    expect(gameSideboarding(3, reverted, null)).toEqual({
      base: 2, in: [{ name: 'Opt', count: 2 }], out: [{ name: 'Negate', count: 2 }], totals: null,
    });
  });

  it('never repeats Game 1 changes or totals for an unchanged or missing Game 2 list', () => {
    expect(gameSideboarding(3, { in: [], out: [] }, { ...changes, base_lands: 23 })).toEqual({
      base: 2, in: [], out: [], totals: '60 cards · 24 lands',
    });
    expect(gameSideboarding(3, null, changes)).toBeNull();
    expect(gameSideboarding(3, undefined, changes)).toBeNull();
  });

  it('lists the cards in and out, most copies first, unchanged cards left out', () => {
    expect(deckSwaps(changes)).toEqual({
      in: [
        { name: 'Negate', count: 2 },
        { name: 'Duress', count: 1 },
      ],
      out: [
        { name: 'Opt', count: 2 },
        { name: 'Spell Pierce', count: 1 },
      ],
    });
  });

  it('gives the deck size and lands, with what they were when sideboarding changed them', () => {
    expect(swapTotalsText(changes)).toBe('60 cards · 24 lands');
    expect(swapTotalsText({ ...changes, deck_total: 61, lands: 23 })).toBe('61 cards, was 60 · 23 lands, was 24');
  });

  it('writes a swap with a plus or a real minus sign', () => {
    expect(swapText({ name: 'Negate', count: 2 }, 'in')).toBe('+2 Negate');
    expect(swapText({ name: 'Opt', count: 2 }, 'out')).toBe('−2 Opt');
  });
});

describe('the sideboard rows', () => {
  const cards = (count: number) => Array.from({ length: count }, (_, index) => index);

  it('is one row up to ten cards and even rows past that', () => {
    expect(sideboardRows(cards(0))).toEqual([]);
    expect(sideboardRows(cards(3)).map((row) => row.length)).toEqual([3]);
    expect(sideboardRows(cards(10)).map((row) => row.length)).toEqual([10]);
    expect(sideboardRows(cards(11)).map((row) => row.length)).toEqual([6, 5]);
    expect(sideboardRows(cards(15)).map((row) => row.length)).toEqual([8, 7]);
    expect(sideboardRows(cards(23)).map((row) => row.length)).toEqual([8, 8, 7]);
    expect(sideboardRows(cards(15)).flat()).toEqual(cards(15));
  });
});
