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

/** What a model costs for the table's order: its typical review, else that review at its list prices. */
function costOf(price: AiModelPrice | null): number | null {
  if (!price) return null;
  if (price.typical_usd != null) return price.typical_usd;
  // Prices are per million tokens: about 3,000 in and 800 out.
  return price.input * 0.003 + price.output * 0.0008;
}

/**
 * The price table's rows: the model in use first, then the others from the
 * cheapest typical review up (the output price, then the list's own order,
 * break a tie), models without a price last. Each id once.
 */
export function modelsByCost(
  ids: string[],
  prices: AiPrices | null | undefined,
  provider: string,
  chosen: string,
): string[] {
  const unique = [...new Set(ids.filter(Boolean))];
  const rows = unique.map((id, index) => {
    const price = priceOf(prices, provider, id);
    return { id, index, cost: costOf(price), output: price?.output ?? 0 };
  });
  rows.sort((a, b) => {
    if ((a.id === chosen) !== (b.id === chosen)) return a.id === chosen ? -1 : 1;
    if ((a.cost === null) !== (b.cost === null)) return a.cost === null ? 1 : -1;
    return (a.cost ?? 0) - (b.cost ?? 0) || a.output - b.output || a.index - b.index;
  });
  return rows.map((row) => row.id);
}

/** The most each row may grow to use up height that is less than one more row. */
export const ROW_STRETCH_MAX = 6;

export interface RowFit {
  /** How many rows to draw. */
  rows: number;
  /** Whole pixels added to each row's height. */
  stretch: number;
  /** What is still left over, under one pixel a row: space after the table. */
  rest: number;
}

/**
 * How many rows fill a table whose height should end where a neighbour does.
 * `bodyHeight` is the height of the `rows` rows drawn now, each `stretch`
 * pixels taller than it needs; `rest` the space after the table now; `room`
 * how far the card may still grow (negative: it must shrink). Whole rows only:
 * what is left goes to the rows a pixel at a time (`ROW_STRETCH_MAX` each at
 * most), then after the table. With too few rows to fill it, nothing is added.
 */
export function fitRows({
  bodyHeight,
  rows,
  stretch,
  rest,
  room,
  min,
  max,
}: {
  bodyHeight: number;
  rows: number;
  stretch: number;
  rest: number;
  room: number;
  min: number;
  max: number;
}): RowFit {
  const fewest = Math.min(min, max);
  if (rows <= 0 || bodyHeight <= 0) return { rows: fewest, stretch: 0, rest: 0 };
  const rowHeight = bodyHeight / rows - stretch;
  if (rowHeight <= 0) return { rows: fewest, stretch: 0, rest: 0 };
  const total = bodyHeight + rest + room;
  const fit = Math.max(fewest, Math.min(max, Math.floor(total / rowHeight)));
  const spare = total - fit * rowHeight;
  if (spare <= 0) return { rows: fit, stretch: 0, rest: 0 };
  const each = Math.floor(spare / fit);
  // Every model is drawn and there is still more than the rows can take: leave it.
  if (each > ROW_STRETCH_MAX) return { rows: fit, stretch: 0, rest: 0 };
  return { rows: fit, stretch: each, rest: spare - each * fit };
}
