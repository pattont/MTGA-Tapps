import { describe, expect, it } from 'vitest';
import { bandText, deckLine, opponentRecord, railTitle } from '../opponentModel';
import type { OverlayOpponent } from '../types';
import { opponentBlock } from './fixtures';

/** The block with its deck line from the deck-names file (or a Brawl commander). */
function named(deck: Partial<OverlayOpponent['deck']>): OverlayOpponent {
  return { ...opponentBlock(), deck: { label: 'Rakdos Midrange', source: 'list', matched_cards: null, ...deck } };
}

describe('deck names in the opponent panel', () => {
  it('shows the earlier deck on the panel and rail without a guessed record', () => {
    const prior = named({ source: 'match' });
    expect(deckLine(prior)).toEqual({ name: 'Rakdos Midrange', note: 'From this match' });
    expect(bandText(prior).note).toBe('From this match');
    expect(railTitle(prior)).toBe('Rakdos Midrange (from this match)');
  });

  it('says a list or rule name comes from the meta decks or the signature cards', () => {
    expect(deckLine(named({ source: 'list' }))).toEqual({ name: 'Rakdos Midrange', note: 'Matches current meta decks' });
    expect(deckLine(named({ source: 'rule' }))).toEqual({ name: 'Rakdos Midrange', note: 'From its signature cards' });
    expect(bandText(named({ source: 'list' }))).toEqual({ label: 'Their deck', note: 'Matches current meta decks' });
    expect(bandText(named({ source: 'rule' }))).toEqual({ label: 'Their deck', note: 'From its signature cards' });
    // A file name has no record against it (an older tracker sent the colours').
    expect(railTitle(named({ source: 'list' }))).toBe('Rakdos Midrange (matches current meta decks)');
  });

  it('shows no record beside a deck-names file name, and keeps the others', () => {
    for (const source of ['list', 'rule', 'role', 'makeup'] as const) {
      expect(opponentRecord(named({ source }))).toBeNull();
    }
    expect(opponentRecord(named({ source: 'history', matched_cards: 3 }))).toEqual({ wins: 3, losses: 1 });
    expect(opponentRecord(named({ source: 'colors' }))).toEqual({ wins: 3, losses: 1 });
    expect(opponentRecord(named({ source: 'commander' }))).toEqual({ wins: 3, losses: 1 });
    expect(opponentRecord(null)).toBeNull();
    expect(railTitle(named({ source: 'history', matched_cards: 3 }))).toBe('Rakdos Midrange (likely · 3 cards match your history) · You 3–1');
  });

  it('says a role or makeup name comes from the colours and cards', () => {
    for (const source of ['role', 'makeup'] as const) {
      expect(deckLine(named({ label: 'Rakdos Aggro', source }))).toEqual({ name: 'Rakdos Aggro', note: 'By its colours and cards' });
      expect(bandText(named({ label: 'Rakdos Aggro', source })).note).toBe('By its colours and cards');
    }
  });

  it('keeps the commander in Brawl and adds the deck type to its note', () => {
    const brawl = named({ label: 'Zada, Hedron Grinder', source: 'commander', type: 'Boros Aggro' });
    expect(deckLine(brawl)).toEqual({ name: 'Zada, Hedron Grinder', note: 'Commander · Boros Aggro' });
    expect(bandText(brawl)).toEqual({ label: 'Their deck', note: 'Commander · Boros Aggro' });
    // No type (or a tracker that sends none): as before.
    expect(deckLine(named({ label: 'Zada, Hedron Grinder', source: 'commander', type: null })).note).toBe('Commander');
    expect(bandText(named({ label: 'Zada, Hedron Grinder', source: 'commander' })).note).toBe('Their commander');
  });
});
