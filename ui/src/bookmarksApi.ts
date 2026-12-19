/** Replay bookmarks' reads and writes (`/api/replay-bookmarks`, replay_bookmarks.py). */
import type { BookmarkAnchor, BookmarksAnswer, ReplayBookmark } from './bookmarks';

/** A refused request, with the server's own words. */
export class BookmarkError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'BookmarkError';
    this.status = status;
  }
}

async function failure(response: Response): Promise<BookmarkError> {
  let message = `HTTP ${response.status}`;
  try {
    const text = (await response.text()).trim();
    try {
      const body = JSON.parse(text) as { error?: unknown };
      message = typeof body.error === 'string' && body.error ? body.error : text || message;
    } catch {
      message = text || message;
    }
  } catch {
    // No body.
  }
  return new BookmarkError(response.status, message);
}

export async function fetchBookmarks(gameId: string, signal?: AbortSignal): Promise<BookmarksAnswer> {
  const response = await fetch(`/api/replay-bookmarks?game_id=${encodeURIComponent(gameId)}`, { signal });
  if (!response.ok) throw await failure(response);
  return response.json() as Promise<BookmarksAnswer>;
}

const BOOKMARK_CHANGE = 'tapps.bookmarkChange';

export function onBookmarksChanged(callback: () => void): () => void {
  const storage = (event: StorageEvent) => {
    if (event.key === BOOKMARK_CHANGE) callback();
  };
  window.addEventListener(BOOKMARK_CHANGE, callback);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(BOOKMARK_CHANGE, callback);
    window.removeEventListener('storage', storage);
  };
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw await failure(response);
  const answer = await response.json() as T;
  window.dispatchEvent(new Event(BOOKMARK_CHANGE));
  try {
    localStorage.setItem(BOOKMARK_CHANGE, `${Date.now()}-${Math.random()}`);
  } catch {
    // Storage unavailable.
  }
  return answer;
}

/** Bookmark one moment; the same moment twice answers the bookmark it has (`created: false`). */
export function addBookmark(
  gameId: string,
  anchor: BookmarkAnchor,
  note?: string | null,
  pending?: boolean,
): Promise<{ bookmark: ReplayBookmark; created: boolean }> {
  return post('/api/replay-bookmarks', { game_id: gameId, ...anchor, ...(note ? { note } : {}), ...(pending ? { pending } : {}) });
}

/** Change (or, with null, clear) a bookmark's note. */
export function setBookmarkNote(id: number, note: string | null): Promise<{ bookmark: ReplayBookmark }> {
  return post('/api/replay-bookmarks/note', { id, note });
}

export function removeBookmark(id: number): Promise<{ removed: ReplayBookmark }> {
  return post('/api/replay-bookmarks/remove', { id });
}

export function addLiveBookmark(gameId: string): Promise<{ bookmark: ReplayBookmark; created: boolean }> {
  return post('/api/replay-bookmarks/live', { game_id: gameId });
}

export function reviewBookmark(id: number): Promise<{ bookmark: ReplayBookmark }> {
  return post('/api/replay-bookmarks/review', { id });
}
