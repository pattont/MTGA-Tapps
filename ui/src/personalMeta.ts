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
}

export interface MetaResponse {
  period: { first: string; last: string; previous_first: string; previous_last: string };
  current: RecordCount;
  previous: RecordCount;
  rows: FieldRow[];
  formats: { id: string; label: string }[];
  raw_formats: { raw_format: string; format_label: string }[];
  min_decided: number;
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
