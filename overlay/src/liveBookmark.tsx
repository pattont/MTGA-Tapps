import { useEffect, useRef, useState } from 'preact/hooks';
import { tauri } from './tauri';
import type { OverlayPayload } from './types';

interface BookmarkResponse {
  created: boolean;
  bookmark: { id: number; turn: number | null };
}

interface Notice {
  text: string;
  undo?: number;
  railText?: string;
}

export function bookmarkGame(payload: OverlayPayload | null, enabled: boolean): string | null {
  return enabled && payload?.tracker.state === 'live' && payload.state?.game_active !== false &&
    !payload.state?.game_over && !payload.state?.mid_game_attach ? payload.live_bookmark?.game_id ?? null : null;
}

/** Requests are serialized per page; a repeated press can never replace the
 * Undo target with a previously saved mark. */
export function useLiveBookmark(payload: OverlayPayload | null, enabled: boolean, cursor?: { x: number; y: number } | null) {
  const gameId = bookmarkGame(payload, enabled);
  const current = useRef(gameId);
  current.current = gameId;
  const [notice, setNotice] = useState<Notice | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [overButton, setOverButton] = useState(false);
  const [pending, setPending] = useState(0);
  const queue = useRef(Promise.resolve());
  const last = useRef<Notice | null>(null);
  const show = (next: Notice | null) => {
    last.current = next;
    setNotice(next);
  };
  const create = () => {
    const id = current.current;
    if (!id) return;
    setPending((count) => count + 1);
    queue.current = queue.current.then(async () => {
      try {
        const response = await tauri.invoke<BookmarkResponse>('live_bookmark_write', { gameId: id });
        const turn = response.bookmark.turn == null ? 'Moment' : `Turn ${response.bookmark.turn}`;
        const undo = response.created || last.current?.undo === response.bookmark.id ? response.bookmark.id : undefined;
        show({ text: `${turn} ${response.created ? 'bookmarked' : 'already bookmarked'}`,
          railText: response.created ? `${turn} Saved` : 'Already saved', undo });
      } catch {
        show({ text: 'Bookmark failed' });
      } finally {
        setPending((count) => count - 1);
      }
    });
  };
  const undo = (id: number) => {
    queue.current = queue.current.then(async () => {
      try {
        await tauri.invoke('live_bookmark_write', { removeId: id });
        if (last.current?.undo === id) {
          setFocused(false);
          show({ text: 'Bookmark removed' });
        }
      } catch {
        show({ text: 'Undo failed', undo: id });
      }
    });
  };
  const createRef = useRef(create);
  createRef.current = create;
  useEffect(() => {
    let disposed = false;
    let off: (() => void) | undefined;
    void tauri.listen('overlay-bookmark', () => createRef.current()).then((unlisten) => {
      if (disposed) unlisten();
      else off = unlisten;
    });
    return () => { disposed = true; off?.(); };
  }, []);
  useEffect(() => {
    if (!notice || hovered || focused) return;
    const timer = setTimeout(() => show(null), 2000);
    return () => clearTimeout(timer);
  }, [notice, hovered, focused]);
  useEffect(() => {
    if (cursor === undefined || typeof document.elementFromPoint !== 'function') return;
    const hit = cursor && document.elementFromPoint(cursor.x, cursor.y);
    setHovered(Boolean(hit?.closest('.live-bookmark-toast')));
    setOverButton(Boolean(hit?.closest('.live-bookmark-button:not(:disabled)')));
  }, [cursor, notice, gameId]);
  const interacting = Boolean(notice || pending || (gameId && overButton));
  useEffect(() => {
    void tauri.invoke('set_bookmark_interaction', { active: interacting });
  }, [interacting]);
  return { gameId, notice, create, undo, setHovered, setFocused, setOverButton };
}

export function LiveBookmark({ control, compact = false, showIcon = true }: { control: ReturnType<typeof useLiveBookmark>; compact?: boolean; showIcon?: boolean }) {
  const { gameId, notice, create, undo, setHovered, setFocused, setOverButton } = control;
  return <>
    {showIcon && <button type="button" class="live-bookmark-button" disabled={!gameId} onClick={create}
      onMouseEnter={() => setOverButton(true)} onMouseLeave={() => setOverButton(false)}
      title="Bookmark this moment" aria-label="Bookmark this moment">
      <svg viewBox="1 1 22 22" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path stroke-linejoin="round" d="M5 3h14v18l-7-4.5L5 21z" />
      </svg>
    </button>}
    {notice && <div class="live-bookmark-toast" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocusIn={() => setFocused(true)} onFocusOut={() => setFocused(false)}>
      <span role="status" aria-label={notice.text} title={notice.text}>{compact ? notice.railText ?? notice.text : notice.text}</span>
      {notice.undo != null && <button type="button" onClick={() => undo(notice.undo!)}>Undo</button>}
    </div>}
  </>;
}
