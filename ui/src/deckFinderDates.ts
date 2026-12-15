import type { DeckFinderDeck } from './api';

// Moxfield can carry its update date in Notes alone.
export function listingDate(deck: DeckFinderDeck): string | null {
  const { date, notes } = deck.cells ?? {};
  return [date, deck.event_date, deck.source_site === 'moxfield.com' ? notes : null]
    .find(value => value && value !== '-' && value !== '—') ?? null;
}

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

function validDay(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return 0;
  return year * 10000 + month * 100 + day;
}

// Compare calendar days, independent of the browser's locale and time zone.
// YouTube uses ISO, Magic.gg uses English month names, and the other
// providers format dates as month/day/year.
function dayKey(value: string | null): number {
  if (!value) return 0;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (iso) return validDay(+iso[1], +iso[2], +iso[3]);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (us) return validDay(+us[3], +us[1], +us[2]);
  const named = /^([a-z]+) (\d{1,2}),? (\d{4})$/i.exec(value);
  if (!named) return 0;
  const month = named[1].toLowerCase();
  const index = MONTHS.findIndex(name => name === month || name.slice(0, 3) === month);
  return validDay(+named[3], index + 1, +named[2]);
}

// Stable ties preserve tournament standings and the source ranking on
// undated lists such as Untapped. Number the entire list before pagination.
export function newestDecksFirst(decks: DeckFinderDeck[]) {
  return decks.map(deck => ({ deck, day: dayKey(listingDate(deck)) }))
    .sort((a, b) => b.day - a.day)
    .map(({ deck }, i) => ({ ...deck, index: i + 1 }));
}
