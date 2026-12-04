/**
 * The replay's bookmarks: the game's list (`useGameBookmarks`), where each
 * sits on the scrub bar, and the note field. `bookmarkNow` (the button and
 * B) pauses, bookmarks the moment on screen at once and opens the note field;
 * Enter saves the note, Esc keeps the bookmark without one.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { cleanBookmarkNote, type ReplayBookmark } from '../../bookmarks';
import { useGameBookmarks, type GameBookmarks } from '../../useGameBookmarks';
import { anchorAt, pinAt, pinPlacements, type PinPlacement } from '../bookmarks';
import type { PlaybackClock } from '../player';
import type { ReplayStream } from '../types';

export interface BookmarkEditor {
  /** The bookmark the field writes to; null while a new one is still being saved. */
  bookmark: ReplayBookmark | null;
  /** Made by this press (Esc keeps it without a note) rather than an edit of one made before. */
  isNew: boolean;
  /** Turn and time of the moment, for the field's heading. */
  turn: number | null;
  t: number | null;
}

export interface ReplayBookmarks {
  marks: GameBookmarks;
  pins: PinPlacement[];
  /** Bookmarks can be made now (the table exists, a wide window, no video export open). */
  enabled: boolean;
  editor: BookmarkEditor | null;
  bookmarkNow: () => void;
  editNote: (bookmark: ReplayBookmark) => void;
  /** Enter: save the note (empty clears it) and close the field. */
  saveNote: (text: string) => Promise<void>;
  /** Esc: close the field; a new bookmark stays, without a note. */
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
  const pending = useRef<Promise<ReplayBookmark | null> | null>(null);
  const enabled = available && marks.ready;

  const bookmarkNow = useCallback(() => {
    if (!enabled) return;
    clock.pause();
    const index = clock.snapshot.index;
    const there = pinAt(pins, index);
    if (there) {
      setEditor({ bookmark: there.bookmark, isNew: false, turn: there.bookmark.turn, t: there.bookmark.t });
      return;
    }
    const anchor = anchorAt(stream, index);
    setEditor({ bookmark: null, isNew: true, turn: anchor.turn, t: anchor.t });
    const saving = marks.add(anchor).then(
      ({ bookmark, created }) => {
        setEditor((open) => (open && open.isNew && open.bookmark === null ? { ...open, bookmark, isNew: created } : open));
        return bookmark;
      },
      () => {
        setEditor((open) => (open && open.bookmark === null ? null : open));
        return null;
      },
    );
    pending.current = saving;
  }, [enabled, clock, pins, stream, marks]);

  const editNote = useCallback((bookmark: ReplayBookmark) => {
    setEditor({ bookmark, isNew: false, turn: bookmark.turn, t: bookmark.t });
  }, []);

  const closeEditor = useCallback(() => setEditor(null), []);

  const saveNote = useCallback(
    async (text: string) => {
      const open = editor;
      setEditor(null);
      if (!open) return;
      const bookmark = open.bookmark ?? (await pending.current);
      if (!bookmark) return;
      const note = cleanBookmarkNote(text);
      if (note === bookmark.note) return;
      await marks.setNote(bookmark.id, note).catch(() => undefined);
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

  return { marks, pins, enabled, editor, bookmarkNow, editNote, saveNote, closeEditor, seekTo };
}
