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

  it('names the newest N games before the day, as the games report does', () => {
    expect(coachFileBase({ deck: 'Gearwright Artifacts (X)', until: '2026-12-01T21:40:00', newest: 25 })).toBe(
      'gearwright-artifacts-x-report-newest-25-2026-12-01',
    );
    expect(coachFileBase({ deck: null, until: '2026-12-01', newest: 100 })).toBe('all-decks-report-newest-100-2026-12-01');
    expect(coachFileBase({ deck: null, until: '2026-12-01', newest: null })).toBe('all-decks-report-2026-12-01');
  });

});

describe('games report file names', () => {
  it('starts with games, then the range and the newest game, never "all-decks"', () => {
    expect(gamesFileBase({ days: 30, newestGame: '2026-12-06T21:40:00' })).toBe('games-last-30-days-2026-12-06');
    expect(gamesFileBase({ days: 7, newestGame: '2026-12-06 08:00:00' })).toBe('games-last-7-days-2026-12-06');
    expect(gamesFileBase({ days: 90, newestGame: '2026-12-06' })).toBe('games-last-90-days-2026-12-06');
    expect(gamesFileBase({ newestGame: '2026-12-06' })).toBe('games-all-time-2026-12-06');
    expect(gamesFileBase({ days: 1, newestGame: '2026-12-06' })).toBe('games-today-2026-12-06');
    expect(gamesFileBase({ days: 30, newestGame: null })).toBe('games-last-30-days');
    expect(gamesFileBase({ deck: '', newestGame: '2026-12-06' })).not.toContain('all-decks');
  });

  it('names the newest N, the result alone and the deck only when the page has one', () => {
    expect(gamesFileBase({ newest: 25, result: 'loss', newestGame: '2026-12-06T10:00:00' })).toBe('games-newest-25-losses-2026-12-06');
    expect(gamesFileBase({ deck: 'Boros Mice', result: 'win', newestGame: '2026-12-06' })).toBe('games-boros-mice-all-time-wins-2026-12-06');
    expect(gamesFileBase({ deck: 'Gearwright Artifacts (X)', days: 30, newestGame: '2026-11-23' })).toBe('games-gearwright-artifacts-x-last-30-days-2026-11-23');
    expect(gamesFileBase({ deck: 'Café Combo', newest: 10, newestGame: '2026-11-23' })).toBe('games-cafe-combo-newest-10-2026-11-23');
  });

  it('names games picked by hand by how many, the deck only when every one used it, and the newest game\'s day', () => {
    expect(gamesFileBase({ picked: 4, newestGame: '2026-12-01T21:40:00' })).toBe('games-selected-4-2026-12-01');
    expect(gamesFileBase({ picked: 1, deck: 'Boros Mice', newestGame: '2026-12-01' })).toBe('games-boros-mice-selected-1-2026-12-01');
    // Picked games have no period, newest-N or result of their own.
    expect(gamesFileBase({ picked: 31, days: 30, newest: 25, result: 'loss', newestGame: '2026-12-01' })).toBe('games-selected-31-2026-12-01');
  });

  it('writes a From–To range as its dates and leaves the newest game out after it', () => {
    expect(gamesFileBase({ since: '2026-03-01', until: '2026-04-02', newestGame: '2026-04-01' })).toBe('games-2026-03-01-to-2026-04-02');
    expect(gamesFileBase({ since: '2026-03-01', newestGame: '2026-04-01' })).toBe('games-from-2026-03-01');
    expect(gamesFileBase({ until: '2026-04-02', result: 'loss', newestGame: '2026-04-01' })).toBe('games-to-2026-04-02-losses');
    // A range wins over "last N days"; the newest N wins over both.
    expect(gamesFileBase({ days: 30, since: '2026-03-01', until: '2026-04-02' })).toBe('games-2026-03-01-to-2026-04-02');
    expect(gamesFileBase({ newest: 50, days: 30, newestGame: '2026-04-01' })).toBe('games-newest-50-2026-04-01');
  });

  it('keeps the name safe: lower case, no accents, no odd characters', () => {
    const name = gamesFileBase({ deck: '  Ünïcode / Deck!! ', days: 30, newestGame: '2026-12-06' });
    expect(name).toBe('games-unicode-deck-last-30-days-2026-12-06');
    expect(gamesFileBase({ deck: '日本語', newestGame: null })).toBe('games-all-time');
  });
});
