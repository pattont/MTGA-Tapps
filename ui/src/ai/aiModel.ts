/** Pure helpers for Settings → AI: cached prices and calendar months. */
import type { AiModelPrice, AiPrices } from '../api';

export const AI_OFF_TEXT = 'AI is off. Nothing is sent to any AI provider.';

const DATE_SUFFIX = /-(\d{4}-\d{2}-\d{2}|\d{8})$/u;

/** A model's cached price: its exact id, then without a trailing date (as the tracker matches). */
export function priceOf(prices: AiPrices | null | undefined, provider: string, model: string): AiModelPrice | null {
  const entries = prices?.models?.[provider];
  if (!entries || !model) return null;
  return entries[model] ?? entries[model.replace(DATE_SUFFIX, '')] ?? null;
}

/** "2026-11" -> "November 2026". */
export function monthTitle(month: string): string {
  const [year, number] = month.split('-').map(Number);
  return new Date(year, number - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

/** The month before or after "YYYY-MM". */
export function shiftMonth(month: string, by: number): string {
  const [year, number] = month.split('-').map(Number);
  const date = new Date(year, number - 1 + by, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** This calendar month, local time, as "YYYY-MM". */
export function thisMonth(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}
