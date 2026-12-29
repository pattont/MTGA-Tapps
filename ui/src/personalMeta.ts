import { opponentDeckHref } from './opponentGrid';
import type { PlanState } from './useMatchupOverview';
import type { SnapshotFilters } from './api';

export interface RecordCount {
  games: number;
  wins: number;
  losses: number;
}

export interface DeckRecord extends RecordCount {
  deck: string;
  formats: string[];
}

export interface FieldRow {
  group: string | null;
  names: string[];
  matchups: { name: string; format: string; previous: boolean }[];
  current: RecordCount;
  previous: RecordCount;
  share: number | null;
  previous_share: number | null;
  change: number | null;
  decks: DeckRecord[];
  trend?: number[];
  card?: string | null;
  colors?: string;
  plans?: Record<string, PlanState>;
}

export interface MetaResponse {
  period: { first: string; last: string; previous_first: string; previous_last: string };
  current: RecordCount;
  previous: RecordCount;
  rows: FieldRow[];
  formats: { id: string; label: string }[];
  raw_formats: { raw_format: string; format_label: string }[];
  min_decided: number;
  weeks?: { first: string; last: string; games: number }[];
}

export function metaRate(record: RecordCount): number | null {
  const decided = record.wins + record.losses;
  return decided ? 100 * record.wins / decided : null;
}

export function strongestDeck(decks: DeckRecord[], minimum: number): DeckRecord | undefined {
  return decks.filter((deck) => deck.deck !== '(unknown)' && deck.wins + deck.losses >= minimum)
    .sort((a, b) => (metaRate(b) ?? 0) - (metaRate(a) ?? 0) || b.games - a.games)[0];
}

export function metaScope(filters: SnapshotFilters) {
  const params = new URLSearchParams();
  if (filters.deck) params.set('deck', filters.deck);
  if (filters.format) params.set('raw_format', filters.format);
  if (filters.days) params.set('days', String(filters.days));
  if (filters.since) params.set('since', filters.since);
  if (filters.until) params.set('until', filters.until);
  return params;
}

export function rateChange(row: FieldRow): number | null {
  const now = metaRate(row.current);
  const before = metaRate(row.previous);
  if (now === null || before === null) return null;
  return Math.round((now - before) * 10) / 10;
}

export function comparable(row: FieldRow, minimum: number) {
  return [row.current, row.previous].every((record) => record.wins + record.losses >= minimum);
}

/** Require some volume on the side that grew or fell. Never infer a shift across an empty period. */
export function metaHighlights(data: MetaResponse) {
  const minimum = data.min_decided;
  const named = data.rows.filter(row => row.group && row.change != null);
  const rising = named.filter(row => row.change! > 0 && row.current.games >= minimum)
    .sort((a, b) => b.change! - a.change! || b.current.games - a.current.games)[0];
  const falling = named.filter(row => row.change! < 0 && row.previous.games >= minimum)
    .sort((a, b) => a.change! - b.change! || b.previous.games - a.previous.games)[0];
  const trouble = named.filter(row => row.change! > 0 && row.current.wins + row.current.losses >= minimum
      && row.current.wins < row.current.losses)
    .sort((a, b) => b.current.losses - a.current.losses || b.change! - a.change!)[0];
  return { rising, falling, trouble };
}

export function fieldHref(data: MetaResponse, row: FieldRow, filters: SnapshotFilters, own?: DeckRecord, sideboard = false) {
  const previous = !row.current.games;
  const period = data.period;
  const since = previous ? period.previous_first : period.first;
  const until = previous ? period.previous_last : period.last;
  const variants = row.matchups.filter(item => item.previous === previous);
  const formats = new Set(own?.formats ?? variants.map(item => item.format));
  const format = formats.size === 1 ? [...formats][0] : filters.format;
  const names = [...new Set(variants.filter(item => !format || item.format === format).map(item => item.name))];
  return opponentDeckHref(row.group!, names.length ? names : row.names,
    { since, until, format, deck: own?.deck ?? filters.deck }, sideboard ? 'sideboard' : undefined);
}

export const pct = (value: number | null) => value === null ? '—' : `${value.toFixed(1)}%`;
export const recordText = (record: RecordCount) => `${record.wins}–${record.losses}`;
export const dateLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function periodText(first: string, last: string) {
  return dateLabel.formatRange(new Date(first + 'T12:00:00'), new Date(last + 'T12:00:00'));
}

export function points(value: number | null) {
  return value === null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(1)} pp`;
}

export function readChoices(key: string) {
  try {
    return new URLSearchParams(sessionStorage.getItem(key) ?? '');
  } catch {
    return new URLSearchParams();
  }
}
