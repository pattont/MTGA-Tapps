/**
 * The games ticked on the Review page for a Games Report: an ordered list of
 * game ids in sessionStorage, so the choice outlives the page (App mounts a
 * new Review page for each address: Losses | Wins, a filter, a period), and a
 * player can pick losses and wins together. Every mounted card and the bar
 * read it through `useReviewSelection`, and every write tells them at once.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react';

export const SELECTION_STORAGE_KEY = 'tapps.review.selection';
/** The most games one report takes; ticking past it does nothing. */
export const MAX_SELECTED = 100;
export const MAX_SELECTED_TEXT = `${MAX_SELECTED} games is the most a report takes`;

/** The stored list, read leniently: anything but a list of ids is an empty selection. */
export function parseSelection(raw: string | null | undefined): string[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item || ids.includes(item)) continue;
    ids.push(item);
    if (ids.length === MAX_SELECTED) break;
  }
  return ids;
}

/** `ids` with `id` ticked (at the end) or unticked. A tick past the cap leaves `ids` as they are. */
export function toggled(ids: readonly string[], id: string, on: boolean): string[] {
  if (on) {
    if (ids.includes(id) || ids.length >= MAX_SELECTED) return [...ids];
    return [...ids, id];
  }
  return ids.filter((item) => item !== id);
}

/** `ids` without the games that are not in `keep` (the history as it is now). */
export function pruned(ids: readonly string[], keep: Iterable<string>): string[] {
  const known = new Set(keep);
  return ids.filter((id) => known.has(id));
}

/** "1 selected", "3 selected": the toolbar it sits in is named "Selected games". */
export function selectionText(count: number): string {
  return `${count} selected`;
}

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function readRaw(): string | null {
  try {
    return storage()?.getItem(SELECTION_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();
/**
 * The list kept in memory when the browser would not store it (storage off):
 * the page still works for its own life. Undefined while storage works.
 */
let memory: string | null | undefined;

function snapshot(): string {
  if (memory !== undefined) return memory ?? '[]';
  return readRaw() ?? '[]';
}

/** The ticked game ids, oldest tick first. */
export function readSelection(): string[] {
  return parseSelection(snapshot());
}

/** Store `ids` (an empty list removes the key) and tell every reader. */
export function writeSelection(ids: readonly string[]): void {
  const clean = parseSelection(JSON.stringify(ids));
  const raw = clean.length ? JSON.stringify(clean) : null;
  try {
    const store = storage();
    if (!store) throw new Error('no storage');
    if (raw) store.setItem(SELECTION_STORAGE_KEY, raw);
    else store.removeItem(SELECTION_STORAGE_KEY);
    memory = undefined;
  } catch {
    memory = raw;
  }
  for (const listener of [...listeners]) listener();
}

/** Tick or untick one game. False when the tick was refused: the cap is reached. */
export function toggleSelected(id: string, on: boolean): boolean {
  const ids = readSelection();
  const next = toggled(ids, id, on);
  if (on && !next.includes(id)) return false;
  if (next.length !== ids.length) writeSelection(next);
  return true;
}

export function clearSelection(): void {
  writeSelection([]);
}

/** Untick these games (gone from the history, say). */
export function unselect(gone: Iterable<string>): void {
  const drop = new Set(gone);
  if (!drop.size) return;
  const ids = readSelection();
  const next = ids.filter((id) => !drop.has(id));
  if (next.length !== ids.length) writeSelection(next);
}

/** Drop the ticked games that are not in `keep`; the ids kept. */
export function pruneSelection(keep: Iterable<string>): string[] {
  const ids = readSelection();
  const next = pruned(ids, keep);
  if (next.length !== ids.length) writeSelection(next);
  return next;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Follow `storage` events too, for a write this module did not make.
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === SELECTION_STORAGE_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export interface ReviewSelection {
  ids: string[];
  count: number;
  atCap: boolean;
  has: (id: string) => boolean;
  toggle: (id: string, on: boolean) => boolean;
  clear: () => void;
  prune: (keep: Iterable<string>) => string[];
}

/** The selection, kept current in every component that reads it. */
export function useReviewSelection(): ReviewSelection {
  // The stored text is the snapshot: equal text, same render.
  const raw = useSyncExternalStore(subscribe, snapshot, () => '[]');
  const ids = useMemo(() => parseSelection(raw), [raw]);
  const has = useCallback((id: string) => ids.includes(id), [ids]);
  return {
    ids,
    count: ids.length,
    atCap: ids.length >= MAX_SELECTED,
    has,
    toggle: toggleSelected,
    clear: clearSelection,
    prune: pruneSelection,
  };
}
