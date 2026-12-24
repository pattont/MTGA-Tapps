import { createContext, useCallback, useContext, useEffect, type RefObject, useState } from 'react';
import { snapshotQueryString, type MatchupRow, type SnapshotFilters } from './api';
import { MAX_DECK_COLUMNS, type OpponentGrouping } from './opponentGrid';
import { usePageVisible } from './usePageVisible';

export type PlanState = 'saved' | 'changed' | 'missing';
export interface OverviewOpponent {
  names: string[];
  recent: ('win' | 'loss' | 'draw')[];
  card: string | null;
  plans: Record<string, PlanState>;
}

type Region = RefObject<HTMLDivElement | null>;
export const MatchupRegion = createContext<Region | null>(null);

/** Observe once per request, including refreshes. Scrolling away and back
 * without a change shouldn't reload the same data or reset the table. */
export function useMatchupLoader(ownRegion?: Region) {
  const parentRegion = useContext(MatchupRegion);
  const region = ownRegion ?? parentRegion;
  const visible = usePageVisible();
  return useCallback((load: (signal: AbortSignal) => void) => {
    if (!visible) return;
    const controller = new AbortController();
    const { signal } = controller;
    let observer: IntersectionObserver | undefined;
    if (region?.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting || signal.aborted) return;
        observer?.disconnect();
        load(signal);
      }, { rootMargin: '300px' });
      observer.observe(region.current);
    } else {
      load(signal);
    }
    return () => { controller.abort(); observer?.disconnect(); };
  }, [region, visible]);
}

export function useMatchupOverview(
  ref: Region, enabled: boolean, filters: SnapshotFilters, grouping: OpponentGrouping, refresh?: MatchupRow[],
) {
  const loadNear = useMatchupLoader(ref);
  const [result, setResult] = useState<{ url: string; rows: Map<string, OverviewOpponent> }>();
  const query = new URLSearchParams(snapshotQueryString(filters));
  query.set('grouping', grouping);
  const url = '/api/matchup/overview?' + query;
  useEffect(() => {
    if (!enabled) return;
    return loadNear(async (signal) => {
      try {
        const response = await fetch(url, { signal });
        if (!response.ok) return;
        const data: { rows: OverviewOpponent[] } = await response.json();
        const rows = new Map<string, OverviewOpponent>();
        for (const row of data.rows) {
          for (const name of row.names) rows.set(name, row);
        }
        if (!signal.aborted) setResult({ url, rows });
      } catch {
        // Keep the snapshot usable if the secondary read is unavailable.
      }
    });
  }, [loadNear, enabled, url, refresh]);
  return result?.url === url ? result.rows : undefined;
}

export const GRID_CHOICES_KEY = 'tapps.overview.matchupGrid';
export const MINIMUMS = [1, 3, 5, 10, 20, 50];
export interface Choices {
  selected?: string[];
  minimum: number;
  hideSmall: boolean;
}

export function readChoices(storageKey = GRID_CHOICES_KEY): Choices {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) || '{}');
    return {
      selected: Array.isArray(value.selected) && value.selected.every((n: unknown) => typeof n === 'string')
        ? [...new Set<string>(value.selected)].slice(0, MAX_DECK_COLUMNS) : undefined,
      minimum: MINIMUMS.includes(value.minimum) ? value.minimum : 1,
      hideSmall: value.hideSmall === true,
    };
  } catch {
    return { minimum: 1, hideSmall: false };
  }
}

/** Load only the active tab. Older servers keep the original snapshot table. */
export function useMatchupTab<T>(view: 'people' | 'colors', filters: SnapshotFilters, refresh: unknown) {
  const loadNear = useMatchupLoader();
  const [result, setResult] = useState<{ url: string; data: T }>();
  const query = new URLSearchParams(snapshotQueryString(filters));
  query.set('view', view);
  const url = '/api/matchup/overview?' + query;
  useEffect(() => loadNear((signal) => {
    void fetch(url, { signal }).then(async (response) => {
      if (!response.ok) return;
      const data = (await response.json())?.[view];
      if (data && !signal.aborted) setResult({ url, data });
    }).catch(() => { /* Keep the existing rows available. */ });
  }), [url, loadNear, view, refresh]);
  return result?.url === url ? result.data : undefined;
}
