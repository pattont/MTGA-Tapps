import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bookmark, ChevronDown } from 'lucide-react';
import {
  autoUpdate, flip, FloatingFocusManager, FloatingPortal, offset, shift,
  useClick, useDismiss, useFloating, useInteractions, useRole,
} from '@floating-ui/react';
import { addBookmark, addLiveBookmark, removeBookmark } from '../bookmarksApi';
import { BOOKMARK_UNDO_MS, bookmarkWhenText, type ReplayBookmark } from '../bookmarks';
import { BookmarkList } from './BookmarkList';
import type { LiveNow } from '../api';
import './liveBookmarks.css';

const EMPTY_MARKS: ReplayBookmark[] = [];

export function LiveBookmarks({ now, replayAvailable }: { now: LiveNow; replayAvailable: boolean }) {
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [toast, setToast] = useState<{ bookmark: ReplayBookmark; added: boolean } | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [patch, setPatch] = useState<{ source: ReplayBookmark[] | undefined; marks: ReplayBookmark[] } | null>(null);
  const remaining = useRef<{ toast: typeof toast; ms: number }>({ toast: null, ms: 0 });
  const marks = patch && patch.source === now.bookmarks ? patch.marks : now.bookmarks ?? EMPTY_MARKS;
  const latest = useRef({ marks, source: now.bookmarks });
  useLayoutEffect(() => {
    latest.current = { marks, source: now.bookmarks };
  }, [marks, now.bookmarks]);
  const ordered = [...marks].sort((a, b) =>
    (b.turn ?? 0) - (a.turn ?? 0) ||
    (b.t ?? 0) - (a.t ?? 0) ||
    (b.row_id ?? 0) - (a.row_id ?? 0) ||
    b.step - a.step ||
    b.created_at.localeCompare(a.created_at),
  );

  useEffect(() => {
    if (!toast || hovered || focused || busy) return;
    if (remaining.current.toast !== toast) remaining.current = { toast, ms: toast.added ? 2000 : BOOKMARK_UNDO_MS };
    const started = Date.now();
    const timer = window.setTimeout(() => setToast(null), remaining.current.ms);
    return () => {
      window.clearTimeout(timer);
      remaining.current.ms = Math.max(0, remaining.current.ms - (Date.now() - started));
    };
  }, [toast, hovered, focused, busy]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function notify(bookmark: ReplayBookmark, added: boolean) {
    setToast({ bookmark, added });
  }

  async function write(action: () => Promise<void>) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setNotice('');
    setError('');
    try { await action(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Bookmark could not be saved.'); }
    finally { writing.current = false; setBusy(false); }
  }

  function put(bookmark: ReplayBookmark, removed = false) {
    const current = latest.current;
    const next = current.marks.filter((mark) => mark.id !== bookmark.id);
    if (!removed) next.push(bookmark);
    setPatch({ source: current.source, marks: next });
  }

  if (!now.live_bookmark && !marks.length && !toast && !error && !notice) return null;

  return (
    <div className="live-bookmarks">
      {now.live_bookmark ? (
        <button type="button" className="game-bookmarks-toggle" title="Bookmark now" aria-label="Bookmark now" disabled={busy} onClick={() => void write(async () => {
          if (!now.game_id) return;
          const { bookmark, created } = await addLiveBookmark(now.game_id);
          put(bookmark);
          if (created) notify(bookmark, true);
          else setNotice(`Already bookmarked · ${bookmarkWhenText(bookmark)}`);
        })}>
          <Bookmark aria-hidden="true" /><span>Bookmark now</span>
        </button>
      ) : null}
      {now.live_bookmark || ordered.length ? (
        <BookmarkMenu count={ordered.length} live={now.in_game} split={Boolean(now.live_bookmark)}>
          <BookmarkList
            gameId={now.game_id ?? ''}
            bookmarks={ordered}
            returnHash="#/live"
            replayAvailable={replayAvailable}
            onRemove={busy ? undefined : (bookmark) => void write(async () => {
              const { removed } = await removeBookmark(bookmark.id);
              put(removed, true);
              notify(removed, false);
            })}
          />
        </BookmarkMenu>
      ) : null}
      {createPortal(
        <div className="live-bookmark-notice" aria-live="polite">
          {toast ? (
            <div className="live-bookmark-toast" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
              onFocus={() => setFocused(true)} onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
              }}>
              {toast.added ? `Bookmark saved · ${bookmarkWhenText(toast.bookmark)}` : 'Bookmark removed.'}
              <button disabled={busy} className="bookmark-undo" type="button" onClick={() => void write(async () => {
                const { bookmark, added } = toast;
                if (added) {
                  await removeBookmark(bookmark.id);
                  put(bookmark, true);
                } else {
                  const { row_id, step, turn, t } = bookmark;
                  const restored = await addBookmark(bookmark.game_id, { row_id, step, turn, t }, bookmark.note, bookmark.pending);
                  put(restored.bookmark);
                }
                setToast(null);
                setFocused(false);
                setHovered(false);
              })}>Undo</button>
            </div>
          ) : null}
          {notice ? <p role="status" className="bookmark-status">{notice}</p> : null}
          {error ? <p role="alert" className="bookmark-error">{error}</p> : null}
        </div>,
        document.body,
      )}
    </div>
  );
}

function BookmarkMenu({ count, live, split, children }: {
  count: number;
  live: boolean;
  split: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Removing the final mark closes the list, even if Undo restores it.
  if (!count && open) setOpen(false);
  const { context, floatingStyles, refs: { setReference, setFloating, floating } } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: 'bottom-end',
    middleware: [offset(6), flip({ padding: 12 }), shift({ padding: 12 })],
    whileElementsMounted: autoUpdate,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    useClick(context), useDismiss(context), useRole(context),
  ]);
  const title = live ? 'Bookmarks' : 'Last game bookmarks';
  const label = `${title} (${count})`;
  return (
    <>
      <button
        type="button"
        ref={setReference}
        disabled={!count}
        className="game-bookmarks-toggle"
        aria-label={label}
        title={label}
        {...getReferenceProps()}
      >
        {!split && <><Bookmark aria-hidden="true" /><span>{title}</span></>}
        {count}
        <ChevronDown aria-hidden="true" className="game-bookmarks-chevron" />
      </button>
      {open ? (
        <FloatingPortal>
          <FloatingFocusManager context={context} modal={false} initialFocus={floating}>
            <div
              ref={setFloating}
              style={floatingStyles}
              className="dashboard-section live-bookmark-menu"
              aria-label={label}
              {...getFloatingProps()}
            >
              <h3>{label}</h3>
              {children}
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      ) : null}
    </>
  );
}
