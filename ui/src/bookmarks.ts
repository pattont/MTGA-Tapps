/**
 * Replay bookmarks, app-level and pure: the types `GET /api/replay-bookmarks`
 * answers with, the note rule (the server's `replay_bookmarks.clean_note`),
 * and the words and links the replay, the game page and the Review page
 * share. Nothing here loads the replay (three.js stays in its own chunk).
 */
import { replayRouteHash } from './routes';

/** At most this many characters in a note (the server refuses more). */
export const BOOKMARK_NOTE_MAX = 200;
/** How long Undo is offered after a bookmark is removed. */
export const BOOKMARK_UNDO_MS = 6000;

/** The moment a bookmark names (docs/REPLAY_FORMAT.md, Bookmarks). */
export interface BookmarkAnchor {
  /** The `game_events.id` of the moment's row; null when it has none or it is gone. */
  row_id: number | null;
  /** Events after the first event of that row. */
  step: number;
  turn: number | null;
  /** Elapsed seconds of the moment (the stream's `t`). */
  t: number | null;
}

export interface ReplayBookmark extends BookmarkAnchor {
  id: number;
  game_id: string;
  note: string | null;
  created_at: string;
  pending?: boolean;
}

export interface BookmarksAnswer {
  /** The database has the bookmarks table (false: nothing can be bookmarked yet). */
  ready: boolean;
  game_id: string;
  bookmarks: ReplayBookmark[];
  max: number;
}

/** A note as the server stores it: whitespace runs collapsed, trimmed, null when empty. */
export function cleanBookmarkNote(text: string | null | undefined): string | null {
  const clean = String(text ?? '')
    .split(/\s+/u)
    .filter(Boolean)
    .join(' ');
  return clean ? clean.slice(0, BOOKMARK_NOTE_MAX) : null;
}

/** "1 bookmark", "3 bookmarks". */
export function bookmarkCountText(count: number): string {
  return `${count} ${count === 1 ? 'bookmark' : 'bookmarks'}`;
}

/** Elapsed game time as m:ss (h:mm:ss past an hour), or null when unknown. */
export function bookmarkTimeText(seconds: number | null | undefined): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null;
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** "Turn 4 · 1:02", "Turn 4", "Before turn 1". */
export function bookmarkWhenText(bookmark: Pick<ReplayBookmark, 'turn' | 't'>): string {
  const time = bookmarkTimeText(bookmark.t);
  const turn = bookmark.turn ? `Turn ${bookmark.turn}` : 'Before turn 1';
  return time ? `${turn} · ${time}` : turn;
}

/** The replay opened at a bookmark's moment (its turn's start when the row is gone). */
export function bookmarkReplayHash(
  gameId: string,
  bookmark: Pick<ReplayBookmark, 'row_id' | 'step' | 'turn'>,
  returnHash?: string | null,
): string {
  return replayRouteHash(gameId, {
    row: bookmark.row_id,
    step: bookmark.row_id !== null ? bookmark.step : null,
    turn: bookmark.turn,
    returnHash,
  });
}

/** Game order: by turn, then time, then when it was made. */
export function sortBookmarks<T extends Pick<ReplayBookmark, 'turn' | 't' | 'id'>>(bookmarks: readonly T[]): T[] {
  return [...bookmarks].sort(
    (a, b) => (a.turn ?? 0) - (b.turn ?? 0) || (a.t ?? 0) - (b.t ?? 0) || a.id - b.id,
  );
}
