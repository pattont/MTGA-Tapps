/**
 * The replay's bookmark controls, beside the transport buttons: Bookmark (or
 * B), previous / next bookmark, the list (jump, change a note, remove with
 * Undo) and the note field a new bookmark opens. Gold is the player's mark.
 * Hidden below 900 px with the rest of the replay (`replay-wide-only`).
 */
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Bookmark, ChevronLeft, ChevronRight, Pencil, X } from 'lucide-react';
import { BOOKMARK_NOTE_MAX, bookmarkCountText, bookmarkWhenText, cleanBookmarkNote, type ReplayBookmark } from '../../bookmarks';
import { neighbourPin, type PinPlacement } from '../bookmarks';
import type { ReplayBookmarks } from '../hooks/useReplayBookmarks';

interface BookmarkControlsProps {
  bookmarks: ReplayBookmarks;
  /** The event index on screen. */
  index: number;
}

/** A one-line note box shared by the draft and the bookmark list. */
function NoteInput({
  label,
  initial,
  onSave,
  onEscape,
}: {
  label: string;
  initial: string;
  onSave: (text: string) => void;
  onEscape: () => void;
}) {
  const [text, setText] = useState(initial);
  const id = useId();
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      onSave(text);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onEscape();
    }
  };
  return (
    <div className="replay-bm-input">
      <label className="visually-hidden" htmlFor={id}>
        {label}
      </label>
      <input
        // Opened by B or Edit: typing starts at once.
        autoFocus
        id={id}
        maxLength={BOOKMARK_NOTE_MAX}
        placeholder="A short note (optional)"
        type="text"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <button className="replay-btn replay-bm-save" type="button" onClick={() => onSave(text)}>
        Save
      </button>
      <button className="replay-btn" type="button" onClick={onEscape}>Cancel</button>
      <span aria-hidden="true" className="replay-bm-count">
        {text.length} / {BOOKMARK_NOTE_MAX}
      </span>
    </div>
  );
}

function BookmarkRow({
  pin,
  current,
  onJump,
  onEdit,
  onRemove,
  onReview,
}: {
  pin: PinPlacement;
  current: boolean;
  onJump: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onReview: () => void;
}) {
  const { bookmark } = pin;
  const when = bookmarkWhenText(bookmark);
  return (
    <li className={`replay-bm-row${current ? ' replay-bm-row-current' : ''}`}>
      <button className="replay-bm-jump" type="button" onClick={onJump} aria-current={current ? 'true' : undefined}>
        <span className="replay-bm-when">{when}</span>
        <span className={bookmark.note ? 'replay-bm-note' : 'replay-bm-note replay-bm-none'}>{bookmark.note ?? 'No note'}{bookmark.pending ? ' · To review' : ''}</span>
      </button>
      <button aria-label={`Change the note of the bookmark at ${when}`} className="replay-bm-icon" title="Change the note" type="button" onClick={onEdit}>
        <Pencil aria-hidden="true" />
      </button>
      <button aria-label={`Remove the bookmark at ${when}`} className="replay-bm-icon" title="Remove" type="button" onClick={onRemove}>
        <X aria-hidden="true" />
      </button>
      {bookmark.pending ? <button className="replay-btn replay-bm-undo replay-bm-review" type="button" onClick={onReview}>Mark reviewed</button> : null}
    </li>
  );
}

export function BookmarkControls({ bookmarks, index }: BookmarkControlsProps) {
  const { marks, pins, enabled, editor, closeEditor } = bookmarks;
  const [listOpen, setListOpen] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const listButtonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const previous = neighbourPin(pins, index, -1);
  const next = neighbourPin(pins, index, 1);

  // Escape also works after focus leaves the input. A pointer dismissal
  // leaves focus with the clicked control, including the bookmark list.
  useEffect(() => {
    if (!listOpen && !editor) return undefined;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (editor && !fieldRef.current?.contains(target) && !addRef.current?.contains(target)) closeEditor();
      if (!groupRef.current?.contains(target)) setListOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      if (editor) {
        closeEditor();
        addRef.current?.focus({ preventScroll: true });
      } else {
        setListOpen(false);
        listButtonRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [listOpen, editor, closeEditor]);

  if (!marks.ready) return null;

  const closeField = (save: boolean, text = '') => {
    if (save) void bookmarks.saveNote(text);
    else bookmarks.closeEditor();
    // Back to the button, so B and the arrow keys work again at once.
    addRef.current?.focus({ preventScroll: true });
  };

  const disabledTitle = 'Bookmarks wait while the video export is open';
  return (
    <div ref={groupRef} aria-label="Bookmarks" className="replay-bm replay-wide-only" role="group">
      <button
        ref={addRef}
        aria-keyshortcuts="B"
        aria-label="Bookmark this moment"
        aria-expanded={Boolean(editor)}
        aria-haspopup="dialog"
        className="replay-btn replay-bm-add"
        disabled={!enabled}
        title={enabled ? 'Bookmark this moment (B)' : disabledTitle}
        type="button"
        onClick={() => {
          setListOpen(false);
          if (editor) closeEditor();
          else bookmarks.bookmarkNow();
        }}
      >
        <Bookmark aria-hidden="true" className="replay-bm-glyph" />
        Bookmark
      </button>
      {pins.length ? (
        <span className="replay-bm-nav">
          <button
            aria-label="Previous bookmark"
            className="replay-btn replay-bm-step"
            disabled={!previous}
            title="Previous bookmark"
            type="button"
            onClick={() => previous && bookmarks.seekTo(previous)}
          >
            <ChevronLeft aria-hidden="true" />
          </button>
          <button
            ref={listButtonRef}
            aria-controls={listOpen ? listId : undefined}
            aria-expanded={listOpen}
            aria-haspopup="dialog"
            aria-label={bookmarkCountText(pins.length)}
            className="replay-btn replay-bm-list-btn"
            title={`This game's ${bookmarkCountText(pins.length)}`}
            type="button"
            onClick={() => setListOpen((open) => !open)}
          >
            <Bookmark aria-hidden="true" className="replay-bm-glyph replay-bm-filled" />
            {pins.length}
          </button>
          <button
            aria-label="Next bookmark"
            className="replay-btn replay-bm-step"
            disabled={!next}
            title="Next bookmark"
            type="button"
            onClick={() => next && bookmarks.seekTo(next)}
          >
            <ChevronRight aria-hidden="true" />
          </button>
        </span>
      ) : null}
      <span aria-live="polite" className="replay-bm-status">
        {marks.removed ? (
          <>
            Bookmark removed.{' '}
            <button className="replay-bm-undo" type="button" onClick={() => void marks.undo()}>
              Undo
            </button>
          </>
        ) : null}
      </span>
      {marks.error ? (
        <span className="replay-bm-error" role="alert">
          {marks.error}
        </span>
      ) : null}

      {editor ? (
        <div ref={fieldRef} aria-label="Bookmark note" className="replay-bm-pop replay-bm-field" role="dialog">
          <p className="replay-bm-pop-title">
            <Bookmark aria-hidden="true" className="replay-bm-glyph replay-bm-filled" />
            {editor.bookmark ? 'Edit bookmark' : 'New bookmark'}
            <span>{bookmarkWhenText(editor.anchor)}</span>
          </p>
          <NoteInput
            initial={editor.bookmark?.note ?? ''}
            label="Note for this bookmark"
            onEscape={() => closeField(false)}
            onSave={(text) => closeField(true, text)}
          />
          <p className="replay-bm-hint">Enter saves. Esc cancels.</p>
        </div>
      ) : null}

      {listOpen && !editor ? (
        <div aria-label="This game's bookmarks" className="replay-bm-pop replay-bm-list" id={listId} role="dialog">
          <p className="replay-bm-pop-title">
            <Bookmark aria-hidden="true" className="replay-bm-glyph replay-bm-filled" />
            Bookmarks in this game
          </p>
          <ol>
            {pins.map((pin) =>
              editing === pin.bookmark.id ? (
                <li key={pin.bookmark.id} className="replay-bm-row replay-bm-row-editing">
                  <span className="replay-bm-when">{bookmarkWhenText(pin.bookmark)}</span>
                  <NoteInput
                    initial={pin.bookmark.note ?? ''}
                    label={`Note for the bookmark at ${bookmarkWhenText(pin.bookmark)}`}
                    onEscape={() => setEditing(null)}
                    onSave={(text) => {
                      setEditing(null);
                      void saveListNote(bookmarks, pin.bookmark, text);
                    }}
                  />
                </li>
              ) : (
                <BookmarkRow
                  key={pin.bookmark.id}
                  current={pin.index === index}
                  pin={pin}
                  onEdit={() => setEditing(pin.bookmark.id)}
                  onJump={() => bookmarks.seekTo(pin)}
                  onReview={() => void marks.review(pin.bookmark)}
                  onRemove={() => void marks.remove(pin.bookmark).catch(() => undefined)}
                />
              ),
            )}
          </ol>
          <p className="replay-bm-hint">Press B to bookmark the moment on screen.</p>
        </div>
      ) : null}
    </div>
  );
}

async function saveListNote(bookmarks: ReplayBookmarks, bookmark: ReplayBookmark, text: string) {
  const note = cleanBookmarkNote(text);
  if (note === bookmark.note) return;
  await bookmarks.marks.setNote(bookmark.id, note).catch(() => undefined);
}
