/**
 * How old each store's prices are, in words, for the Buy on Paper store list.
 * Every store shows its date all the time, so nobody takes an old price for
 * today's.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** A date this many calendar days old or more is marked as old. */
export const OLD_AFTER_DAYS = 2;

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * The calendar day of a store's own date for its list. A time with a zone
 * (Mana Pool's "2026-12-07T21:02:39.166Z") is that moment's local day; one
 * without (Card Kingdom's "2026-12-07 13:11:18") is read by its date, since
 * the store doesn't say its zone. Null when there is no date to read.
 */
export function priceDay(asOf: string): Date | null {
  const text = asOf.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/u.exec(text);
  if (!match) return null;
  if (/T.*(?:Z|[+-]\d{2}:?\d{2})$/u.test(text)) {
    const moment = new Date(text);
    if (!Number.isNaN(moment.getTime())) return startOfDay(moment);
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/**
 * A store's date for its list in words, for the hover text: the local date and
 * time when the store gives its zone ("Dec 7, 2026, 4:02 PM"), else the date
 * alone ("Dec 7, 2026"). The text as given when it holds no date.
 */
export function priceTimeText(asOf: string): string {
  const text = asOf.trim();
  const day = priceDay(text);
  if (!day) return text;
  if (/T.*(?:Z|[+-]\d{2}:?\d{2})$/u.test(text)) {
    const moment = new Date(text);
    if (!Number.isNaN(moment.getTime())) return moment.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  }
  return day.toLocaleDateString('en-US', { dateStyle: 'medium' });
}

/** Whole calendar days from `day` to `now` in local time (0 = today). */
export function daysOld(day: Date, now: Date): number {
  return Math.round((startOfDay(now).getTime() - startOfDay(day).getTime()) / DAY_MS);
}

/** "Updated today", "Updated yesterday", "Updated Dec 1", "Updated Dec 1, 2025". */
export function updatedText(day: Date, now: Date): string {
  const days = daysOld(day, now);
  if (days <= 0) return 'Updated today';
  if (days === 1) return 'Updated yesterday';
  const sameYear = day.getFullYear() === now.getFullYear();
  return `Updated ${day.toLocaleDateString('en-US', sameYear
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' })}`;
}
