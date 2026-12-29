/**
 * The replay's bookmarks: the game's list (`useGameBookmarks`), where each
 * sits on the scrub bar, and the note field. `bookmarkNow` (the button and
 * B) pauses and captures a draft. Only Save or Enter writes it.
 */
import { useCallback, useMemo, useState } from 'react';
import { cleanBookmarkNote, type BookmarkAnchor, type ReplayBookmark } from '../../bookmarks';
import { useGameBookmarks, type GameBookmarks } from '../../useGameBookmarks';
import { anchorAt, pinAt, pinPlacements, type PinPlacement } from '../bookmarks';
import type { PlaybackClock } from '../player';
import type { ReplayStream } from '../types';

export interface BookmarkEditor {
  /** The original moment, even if the playhead moves before Save. */
  anchor: BookmarkAnchor;
  /** Null for a new draft. */
  bookmark: ReplayBookmark | null;
}

export interface ReplayBookmarks {
  marks: GameBookmarks;
  pins: PinPlacement[];
  /** Bookmarks can be made now (the table exists, a wide window, no video export open). */
  enabled: boolean;
  editor: BookmarkEditor | null;
  bookmarkNow: () => void;
  /** Create with an optional note, or change an existing bookmark's note. */
  saveNote: (text: string) => Promise<void>;
  /** Discard the draft without changing saved bookmarks. */
  closeEditor: () => void;
  seekTo: (pin: PinPlacement) => void;
}

export function useReplayBookmarks(
  stream: ReplayStream,
  gameId: string,
  clock: PlaybackClock,
  available: boolean,
): ReplayBookmarks {
  const marks = useGameBookmarks(gameId);
  const pins = useMemo(() => pinPlacements(stream, marks.bookmarks), [stream, marks.bookmarks]);
  const [editor, setEditor] = useState<BookmarkEditor | null>(null);
  const enabled = available && marks.ready;

  const bookmarkNow = useCallback(() => {
    if (!enabled) return;
    clock.pause();
    const index = clock.snapshot.index;
    const bookmark = pinAt(pins, index)?.bookmark ?? null;
    setEditor({ bookmark, anchor: bookmark ?? anchorAt(stream, index) });
  }, [enabled, clock, pins, stream]);

  const closeEditor = useCallback(() => setEditor(null), []);

  const saveNote = useCallback(
    async (text: string) => {
      if (!editor) return;
      setEditor(null);
      const { anchor, bookmark } = editor;
      const note = cleanBookmarkNote(text);
      if (!bookmark) {
        await marks.add(anchor, note).catch(() => undefined);
      } else if (note !== bookmark.note) {
        await marks.setNote(bookmark.id, note).catch(() => undefined);
      }
    },
    [editor, marks],
  );

  const seekTo = useCallback(
    (pin: PinPlacement) => {
      clock.pause();
      clock.seek(pin.seq);
    },
    [clock],
  );

  return { marks, pins, enabled, editor, bookmarkNow, saveNote, closeEditor, seekTo };
}
