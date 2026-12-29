import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onBookmarksChanged } from '../bookmarksApi';
import { fetchReview, type ReviewData, type ReviewQuery } from './reviewApi';
import { withChanges, type LossChange } from './reviewModel';

interface Pending {
  change: LossChange;
  /** The read that will hold the write (set once it succeeded), or null while it is on its way. */
  heldBy: number | null;
  token: number;
}

export type ReviewLoad =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'loaded'; data: ReviewData };

/**
 * The Review page's data for one query, and its writes. A write shows at
 * once (the loss's new state over the last read), then the page reads
 * `/api/review` again; a failed write is taken back and read again. The
 * query is read once: the page is keyed by its address, so another deck,
 * format or period is another page.
 */
export function useReview(query: ReviewQuery) {
  const [fetched, setFetched] = useState<ReviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, Pending>>({});
  const requested = useRef(0);
  const applied = useRef(0);
  const tokens = useRef(0);
  const [asked] = useState(query);

  const load = useCallback((): number => {
    const seq = ++requested.current;
    fetchReview(asked)
      .then((data) => {
        if (seq < applied.current) return;
        applied.current = seq;
        setFetched(data);
        setError(null);
        // Writes this read already holds need no overlay any more.
        setPending((current) => {
          const next = Object.fromEntries(
            Object.entries(current).filter(([, entry]) => entry.heldBy === null || entry.heldBy > seq),
          );
          return Object.keys(next).length === Object.keys(current).length ? current : next;
        });
      })
      .catch((reason: unknown) => {
        if (seq < applied.current) return;
        setError(reason instanceof Error ? reason.message : 'The Review page could not be read.');
      });
    return seq;
  }, [asked]);

  useEffect(() => {
    load();
    return onBookmarksChanged(load);
  }, [load]);

  /** Show `changes` at once, run `request`, then read again; on failure take them back and throw. */
  const write = useCallback(
    async (changes: Record<string, LossChange>, request: () => Promise<unknown>): Promise<void> => {
      const token = ++tokens.current;
      const ids = Object.keys(changes);
      setPending((current) => {
        const next = { ...current };
        for (const id of ids) {
          next[id] = { change: { ...current[id]?.change, ...changes[id] }, heldBy: null, token };
        }
        return next;
      });
      try {
        await request();
      } catch (reason) {
        setPending((current) => {
          const next = { ...current };
          for (const id of ids) {
            if (next[id]?.token === token) delete next[id];
          }
          return next;
        });
        load();
        throw reason;
      }
      const seq = load();
      setPending((current) => {
        const next = { ...current };
        for (const id of ids) {
          if (next[id]?.token === token) next[id] = { ...next[id], heldBy: seq };
        }
        return next;
      });
    },
    [load],
  );

  /** A write that changes no loss on its own (own reasons, older tags): run it, then read again. */
  const writeOther = useCallback(
    async (request: () => Promise<unknown>): Promise<void> => {
      await request();
      load();
    },
    [load],
  );

  const data = useMemo(() => {
    if (!fetched) return null;
    const changes = Object.fromEntries(Object.entries(pending).map(([id, entry]) => [id, entry.change]));
    return withChanges(fetched, changes);
  }, [fetched, pending]);

  let state: ReviewLoad;
  if (data) state = { status: 'loaded', data };
  else if (error) state = { status: 'error', message: error };
  else state = { status: 'loading' };

  return { state, reload: load, write, writeOther };
}
