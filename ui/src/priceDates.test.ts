import { describe, expect, it } from 'vitest';
import { OLD_AFTER_DAYS, daysOld, priceDay, priceTimeText, updatedText } from './priceDates';

const now = new Date(2026, 11, 7, 16, 30);

describe('price dates', () => {
  it('reads a store date with a zone as its local day, one without by its date', () => {
    const manaPool = priceDay('2026-12-07T21:02:39.166Z')!;
    const local = new Date('2026-12-07T21:02:39.166Z');
    expect([manaPool.getFullYear(), manaPool.getMonth(), manaPool.getDate()])
      .toEqual([local.getFullYear(), local.getMonth(), local.getDate()]);
    const cardKingdom = priceDay('2026-12-01 13:11:18')!;
    expect([cardKingdom.getFullYear(), cardKingdom.getMonth(), cardKingdom.getDate()]).toEqual([2026, 11, 1]);
    expect(priceDay('')).toBeNull();
    expect(priceDay('yesterday')).toBeNull();
  });

  it('writes the store date for the hover text', () => {
    expect(priceTimeText('2026-12-01 13:11:18')).toBe('Dec 1, 2026');
    expect(priceTimeText('2026-12-07T21:02:39.166Z'))
      .toBe(new Date('2026-12-07T21:02:39.166Z').toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }));
    expect(priceTimeText('soon')).toBe('soon');
  });

  it('words the date by calendar day', () => {
    expect(updatedText(new Date(2026, 11, 7, 0, 5), now)).toBe('Updated today');
    expect(updatedText(new Date(2026, 11, 6, 23, 55), now)).toBe('Updated yesterday');
    expect(updatedText(new Date(2026, 11, 1), now)).toBe('Updated Dec 1');
    expect(updatedText(new Date(2025, 11, 30), now)).toBe('Updated Dec 30, 2025');
    expect(daysOld(new Date(2026, 11, 5, 23, 59), now)).toBe(OLD_AFTER_DAYS);
  });
});
