import type { AllGamesRow } from './api';
import { colorComboLabel, normalizeColors } from './colorCombos';
import { quickFilterPredicate } from './quickFilters';

/** The Replay list's filters (`#/replay`): pure rules, shared by the page and its tests. */
export type ResultFilter = 'all' | 'win' | 'loss';

export interface ReplayListFilters {
  /** The format pill's id (`quickFilters`). */
  quick: string;
  /** Typed text: part of your deck's name or the opponent's name. */
  query: string;
  result: ResultFilter;
  /** Your deck's colors as WUBRG letters, '' for any. */
  mine: string;
  /** The opponent's colors seen, '' for any. */
  theirs: string;
}

export const NO_REPLAY_FILTERS: ReplayListFilters = { quick: 'all', query: '', result: 'all', mine: '', theirs: '' };

export function hasReplayFilters(filters: ReplayListFilters): boolean {
  return (
    filters.quick !== 'all' || filters.query.trim() !== '' || filters.result !== 'all' || filters.mine !== '' || filters.theirs !== ''
  );
}

function colorsOf(row: AllGamesRow, side: 'mine' | 'theirs'): string {
  return normalizeColors(side === 'mine' ? row.deck_colors : row.opp_colors) ?? '';
}

/** The games the filters leave, in the order given. */
export function filterReplayRows(rows: AllGamesRow[], filters: ReplayListFilters): AllGamesRow[] {
  const matchesQuick = quickFilterPredicate(filters.quick);
  const needle = filters.query.trim().toLocaleLowerCase();
  return rows.filter((row) => {
    if (!matchesQuick(row.format_label.toLocaleLowerCase())) return false;
    if (filters.result !== 'all' && row.outcome !== filters.result) return false;
    if (filters.mine && colorsOf(row, 'mine') !== filters.mine) return false;
    if (filters.theirs && colorsOf(row, 'theirs') !== filters.theirs) return false;
    if (!needle) return true;
    return (
      row.deck_name.toLocaleLowerCase().includes(needle) || (row.opponent_name ?? '').toLocaleLowerCase().includes(needle)
    );
  });
}

export interface ColorOption {
  /** WUBRG letters, e.g. "BG". */
  value: string;
  /** "Golgari", "Mono-Red". */
  label: string;
  games: number;
}

/**
 * The color combinations a select offers for one side: those the games hold,
 * most games first, then by name. Games with no color known are not listed.
 */
export function colorOptions(rows: AllGamesRow[], side: 'mine' | 'theirs'): ColorOption[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const colors = colorsOf(row, side);
    if (colors) counts.set(colors, (counts.get(colors) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, games]) => ({ value, label: colorComboLabel(value) ?? value, games }))
    .sort((a, b) => b.games - a.games || a.label.localeCompare(b.label));
}

/** The record of the games on the list: "38 games · 22–16", and in words for a tooltip and screen readers. */
export function replayRecord(rows: AllGamesRow[]): { text: string; words: string } {
  const wins = rows.filter((row) => row.outcome === 'win').length;
  const losses = rows.filter((row) => row.outcome === 'loss').length;
  const games = `${rows.length.toLocaleString()} ${rows.length === 1 ? 'game' : 'games'}`;
  return {
    text: `${games} · ${wins.toLocaleString()}–${losses.toLocaleString()}`,
    words: `${games}: ${wins.toLocaleString()} ${wins === 1 ? 'win' : 'wins'}, ${losses.toLocaleString()} ${losses === 1 ? 'loss' : 'losses'}`,
  };
}

/** What the list remembers while the tab is open, so Back from a replay lands where you were. */
export interface ReplayListView {
  filters: ReplayListFilters;
  sort: { id: string; direction: 'asc' | 'desc' };
  page: number;
}

const VIEW_KEY = 'tapps.replayList.view';

export function readReplayListView(defaultSort: ReplayListView['sort']): ReplayListView {
  const fresh: ReplayListView = { filters: NO_REPLAY_FILTERS, sort: defaultSort, page: 1 };
  try {
    const stored = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? 'null') as Partial<ReplayListView> | null;
    if (!stored || typeof stored !== 'object') return fresh;
    const filters = (stored.filters ?? {}) as Partial<ReplayListFilters>;
    const text = (value: unknown, fallback: string) => (typeof value === 'string' ? value : fallback);
    const result = filters.result === 'win' || filters.result === 'loss' ? filters.result : 'all';
    const sort = stored.sort;
    return {
      filters: {
        quick: text(filters.quick, 'all'),
        query: text(filters.query, ''),
        result,
        mine: normalizeColors(text(filters.mine, '')) ?? '',
        theirs: normalizeColors(text(filters.theirs, '')) ?? '',
      },
      sort:
        sort && typeof sort.id === 'string' && (sort.direction === 'asc' || sort.direction === 'desc')
          ? { id: sort.id, direction: sort.direction }
          : defaultSort,
      page: typeof stored.page === 'number' && stored.page >= 1 ? Math.floor(stored.page) : 1,
    };
  } catch {
    return fresh;
  }
}

export function storeReplayListView(view: ReplayListView): void {
  try {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify(view));
  } catch {
    // Storage unavailable: the list simply starts fresh next time.
  }
}
