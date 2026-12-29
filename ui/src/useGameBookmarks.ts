/**
 * One game's replay bookmarks, read once and kept current by the page's own
 * writes: add (the same moment twice is one bookmark), change a note, and
 * remove with Undo for a few seconds (Undo adds the same moment again).
 * Shared by the replay, the game page and the Review page's Game details.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { BOOKMARK_UNDO_MS, sortBookmarks, type BookmarkAnchor, type ReplayBookmark } from './bookmarks';
import { addBookmark, fetchBookmarks, removeBookmark, setBookmarkNote, onBookmarksChanged, reviewBookmark } from './bookmarksApi';

export interface GameBookmarks {
  status: 'loading' | 'loaded' | 'error';
  /** The database has the table: bookmarks can be made. False until loaded. */
  ready: boolean;
  bookmarks: ReplayBookmark[];
  /** The last write that failed, in words; cleared by the next write. */
  error: string | null;
  /** The bookmark just removed, while Undo is offered. */
  removed: ReplayBookmark | null;
  add: (anchor: BookmarkAnchor, note?: string | null) => Promise<{ bookmark: ReplayBookmark; created: boolean }>;
  review: (bookmark: ReplayBookmark) => Promise<void>;
  setNote: (id: number, note: string | null) => Promise<ReplayBookmark>;
  remove: (bookmark: ReplayBookmark) => Promise<void>;
  undo: () => Promise<void>;
}

function message(reason: unknown, what: string): string {
  const text = reason instanceof Error ? reason.message.trim() : '';
  return text ? `${what} ${text}` : what;
}

export function useGameBookmarks(gameId: string, enabled = true): GameBookmarks {
  const [state, setState] = useState<{
    gameId: string;
    status: GameBookmarks['status'];
    ready: boolean;
    bookmarks: ReplayBookmark[];
  }>({ gameId, status: 'loading', ready: false, bookmarks: [] });
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<ReplayBookmark | null>(null);
  const undoCandidate = useRef<ReplayBookmark | null>(null);
  const pendingRemovals = useRef(new Set<number>());
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let controller: AbortController;
    const load = () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      fetchBookmarks(gameId, request.signal).then(
        (answer) => {
          if (request.signal.aborted) return;
          setState({
            gameId,
            status: 'loaded',
            ready: answer.ready === true,
            bookmarks: Array.isArray(answer.bookmarks) ? sortBookmarks(answer.bookmarks) : [],
          });
        },
        () => {
          if (!request.signal.aborted) setState({ gameId, status: 'error', ready: false, bookmarks: [] });
        },
      );
    };
    load();
    const unsubscribe = onBookmarksChanged(load);
    return () => { controller.abort(); unsubscribe(); };
  }, [gameId, enabled]);

  useEffect(
    () => () => {
      if (undoTimer.current) clearTimeout(undoTimer.current);
    },
    [],
  );

  const put = useCallback(
    (bookmark: ReplayBookmark) =>
      setState((current) =>
        current.gameId !== bookmark.game_id
          ? current
          : {
              ...current,
              bookmarks: sortBookmarks([...current.bookmarks.filter((entry) => entry.id !== bookmark.id), bookmark]),
            },
      ),
    [],
  );

  const add = useCallback(
    async (anchor: BookmarkAnchor, note?: string | null, pending?: boolean) => {
      setError(null);
      try {
        const answer = await addBookmark(gameId, anchor, note, pending);
        put(answer.bookmark);
        return answer;
      } catch (reason) {
        setError(message(reason, 'The bookmark was not saved.'));
        throw reason;
      }
    },
    [gameId, put],
  );

  const setNote = useCallback(
    async (id: number, note: string | null) => {
      setError(null);
      try {
        const answer = await setBookmarkNote(id, note);
        put(answer.bookmark);
        return answer.bookmark;
      } catch (reason) {
        setError(message(reason, 'The note was not saved.'));
        throw reason;
      }
    },
    [put],
  );

  const review = useCallback(async (bookmark: ReplayBookmark) => {
    setError(null);
    try {
      put((await reviewBookmark(bookmark.id)).bookmark);
    } catch (reason) {
      setError(message(reason, 'The bookmark was not marked reviewed.'));
    }
  }, [put]);

  const clearUndo = useCallback(() => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = null;
    undoCandidate.current = null;
    setRemoved(null);
  }, []);

  const remove = useCallback(
    async (bookmark: ReplayBookmark) => {
      if (pendingRemovals.current.has(bookmark.id)) return;
      pendingRemovals.current.add(bookmark.id);
      setError(null);
      try {
        await removeBookmark(bookmark.id);
        setState((current) => ({ ...current, bookmarks: current.bookmarks.filter((entry) => entry.id !== bookmark.id) }));
      } catch (reason) {
        setError(message(reason, 'The bookmark was not removed.'));
        throw reason;
      } finally {
        pendingRemovals.current.delete(bookmark.id);
      }
      if (undoTimer.current) clearTimeout(undoTimer.current);
      undoCandidate.current = bookmark;
      setRemoved(bookmark);
      undoTimer.current = setTimeout(() => {
        undoTimer.current = null;
        undoCandidate.current = null;
        setRemoved(null);
      }, BOOKMARK_UNDO_MS);
    },
    [],
  );

  const undo = useCallback(async () => {
    const bookmark = undoCandidate.current;
    clearUndo();
    if (!bookmark) return;
    const anchor: BookmarkAnchor = { row_id: bookmark.row_id, step: bookmark.step, turn: bookmark.turn, t: bookmark.t };
    await add(anchor, bookmark.note, bookmark.pending).catch(() => undefined);
  }, [clearUndo, add]);

  const current = state.gameId === gameId ? state : { gameId, status: 'loading' as const, ready: false, bookmarks: [] };
  return {
    status: current.status,
    ready: current.ready,
    bookmarks: current.bookmarks,
    error,
    removed: removed?.game_id === gameId ? removed : null,
    add,
    setNote,
    review,
    remove,
    undo,
  };
}
