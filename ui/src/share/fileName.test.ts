import { describe, expect, it } from 'vitest';
import { cleanDeckName } from './deckName';
import { coachFileBase, gamesFileBase, shareFileBase, slugPart } from './fileName';

describe('share file names', () => {
  it('names the video after both decks and the date', () => {
    expect(shareFileBase('Gearwright Artifacts (X)', 'Temur Battlecrier', '2026-10-27T23:52:40')).toBe(
      'gearwright-artifacts-vs-temur-battlecrier-2026-10-27',
    );
  });

  it('drops every trailing deck tag, removes accents and folds every other run of characters into one hyphen', () => {
    expect(shareFileBase('Izzet Spells (2) (X) (Reddit) (v4)', 'Dimir', '2026-01-02T00:00:00')).toBe('izzet-spells-vs-dimir-2026-01-02');
    expect(shareFileBase("Lórien's  Elves!!", null, '2026-01-02')).toBe('lorien-s-elves-vs-opponent-2026-01-02');
    expect(shareFileBase('Boros Dragons v2 (X) (2)', 'Mono-Green Landfall', '2026-11-09')).toBe(
      'boros-dragons-v2-vs-mono-green-landfall-2026-11-09',
    );
    expect(shareFileBase('  Café -- Tempo!! ', 'Izzet  //  Spells', '2026-01-02')).toBe('cafe-tempo-vs-izzet-spells-2026-01-02');
  });

  it('falls back to "my-deck" and "opponent", and leaves out a missing date', () => {
    expect(shareFileBase(null, null, '')).toBe('my-deck-vs-opponent');
    expect(shareFileBase('', 'Temur', 'not a date')).toBe('my-deck-vs-temur');
    // A name that is only tags leaves nothing to name the file by.
    expect(shareFileBase('🔥🔥', '(X)', '2026-10-27')).toBe('my-deck-vs-opponent-2026-10-27');
  });

  it('caps each deck part and never ends a part with a hyphen', () => {
    const part = slugPart('A very long deck name that goes on and on and on forever');
    expect(part.length).toBeLessThanOrEqual(40);
    expect(part.endsWith('-')).toBe(false);
  });

  it('cleans deck names but keeps a name that is only a tag', () => {
    expect(cleanDeckName('Mono Black Skellies (Reddit)')).toBe('Mono Black Skellies');
    expect(cleanDeckName('Rakdos (Midrange) Demons')).toBe('Rakdos (Midrange) Demons');
    expect(cleanDeckName('(X)')).toBe('(X)');
    expect(cleanDeckName(null)).toBe('');
  });
});

describe('deck report file names', () => {
  it('names the report after the deck as named, then the last day of the period', () => {
    expect(coachFileBase({ deck: 'Gearwright Artifacts (X)', until: '2026-11-23T21:40:00' })).toBe('gearwright-artifacts-x-report-2026-11-23');
    expect(coachFileBase({ deck: 'Café Combo', until: '2026-11-23' })).toBe('cafe-combo-report-2026-11-23');
  });

  it('says all decks without a deck, and leaves out a missing date', () => {
    expect(coachFileBase({ deck: null, until: '2026-01-02' })).toBe('all-decks-report-2026-01-02');
    expect(coachFileBase({ deck: '日本語', until: null })).toBe('all-decks-report');
  });

  it('names a games report after the deck, or all decks, and the newest game', () => {
    expect(gamesFileBase({ deck: 'Gearwright Artifacts (X)', newest: '2026-11-23T21:40:00' })).toBe('gearwright-artifacts-x-games-2026-11-23');
    expect(gamesFileBase({ deck: null, newest: '2026-01-02 08:00:00' })).toBe('all-decks-games-2026-01-02');
    expect(gamesFileBase({ deck: '', newest: null })).toBe('all-decks-games');
  });
});
