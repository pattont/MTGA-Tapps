import { useId, useState } from 'react';
import { Bookmark, ChevronDown, Play, X } from 'lucide-react';
import { bookmarkCountText, bookmarkReplayHash, bookmarkTimeText, type ReplayBookmark } from '../bookmarks';
import type { GameBookmarks } from '../useGameBookmarks';

/**
 * A game's replay bookmarks as a list: the turn, the time, the note, and Open
 * in replay at that moment (teal, a replay affordance, hidden below 900 px
 * like every replay link; the list itself still shows). Gold is the player's
 * mark. Live Scoreboard, Game Detail and Review support Remove. Review
 * opens the replay in a new tab.
 */
export function BookmarkList({
  gameId,
  bookmarks,
  returnHash,
  replayAvailable,
  newTab = false,
  onRemove,
  onReview,
}: {
  gameId: string;
  bookmarks: readonly ReplayBookmark[];
  returnHash: string;
  replayAvailable: boolean;
  newTab?: boolean;
  onReview?: (bookmark: ReplayBookmark) => void;
  onRemove?: (bookmark: ReplayBookmark) => void;
}) {
  return (
    <ol className="bookmark-list">
      {bookmarks.map((bookmark) => {
        const time = bookmarkTimeText(bookmark.t);
        const turn = bookmark.turn ? String(bookmark.turn) : '–';
        const where = bookmark.turn ? `turn ${bookmark.turn}` : 'before turn 1';
        return (
          <li key={bookmark.id} className="bookmark-item">
            <span aria-hidden="true" className="bookmark-turn">
              <small>Turn</small>
              {turn}
            </span>
            <div className="bookmark-body">
              <p className={bookmark.note ? 'bookmark-note' : 'bookmark-note bookmark-no-note'}>
                <span className="visually-hidden">{`Bookmark at ${where}${time ? `, ${time}` : ''}: `}</span>
                {bookmark.note ?? (bookmark.pending ? 'Marked during play' : 'No note')}
              </p>
              <p className="bookmark-meta">
                {time ? <span aria-hidden="true">{time}</span> : null}
                {replayAvailable ? (
                  <a
                    className="bookmark-open replay-wide-only"
                    href={bookmarkReplayHash(gameId, bookmark, returnHash)}
                    rel={newTab ? 'noreferrer' : undefined}
                    target={newTab ? '_blank' : undefined}
                  >
                    <Play aria-hidden="true" />
                    Open in replay
                    {newTab ? <span className="visually-hidden"> (opens a new tab)</span> : null}
                  </a>
                ) : null}
                {bookmark.row_id === null && bookmark.turn ? <span>Start of turn</span> : null}
                {bookmark.pending ? <span>To review</span> : null}
                {bookmark.pending && onReview ? (
                  <button className="bookmark-undo" type="button" onClick={() => onReview(bookmark)}>Mark reviewed</button>
                ) : null}
                {onRemove ? (
                  <button
                    aria-label={`Remove the bookmark at ${where}`}
                    className="bookmark-remove"
                    type="button"
                    onClick={() => onRemove(bookmark)}
                  >
                    <X aria-hidden="true" />
                    Remove
                  </button>
                ) : null}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Game Detail's Bookmarks, in Your take: one line, "Bookmarks (8)", a
 * disclosure that opens the list (Open in replay, Remove with Undo for a few
 * seconds) under the fields at their width. Closed at first, open when the
 * page was opened back from a bookmark's replay. A one-line hint in its place
 * when the game has a replay and none; nothing without the table. The parts
 * are a button and a panel side by side in the caller's wrapping row: the
 * panel takes a line of its own.
 */
export function GameBookmarks({
  gameId,
  marks,
  returnHash,
  replayAvailable,
  defaultOpen = false,
}: {
  gameId: string;
  marks: GameBookmarks;
  returnHash: string;
  replayAvailable: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = `game-bookmarks-${useId().replace(/:/gu, '')}`;
  if (!marks.ready) return null;
  // Empty, the live region stays in the page (so Undo is announced) but takes no room.
  const status = (
    <p aria-live="polite" className="bookmark-status">
      {marks.removed ? (
        <>
          Bookmark removed.{' '}
          <button className="bookmark-undo" type="button" onClick={() => void marks.undo()}>
            Undo
          </button>
        </>
      ) : null}
    </p>
  );
  if (!marks.bookmarks.length) {
    if (!replayAvailable && !marks.removed) return null;
    return (
      <div className="game-bookmarks-empty">
        {status}
        {replayAvailable && !marks.removed ? (
          <p className="bookmark-hint replay-wide-only">
            <Bookmark aria-hidden="true" />
            Bookmark moments while watching the replay.
          </p>
        ) : null}
      </div>
    );
  }
  const count = marks.bookmarks.length;
  const pending = marks.bookmarks.filter((bookmark) => bookmark.pending).length;
  return (
    <>
      <button
        aria-controls={panelId}
        aria-expanded={open}
        className="game-bookmarks-toggle"
        title={bookmarkCountText(count)}
        type="button"
        onClick={() => setOpen((value) => !value)}
      >
        <Bookmark aria-hidden="true" />
        Bookmarks ({count}){pending ? ` · ${pending} to review` : ''}
        <ChevronDown aria-hidden="true" className="game-bookmarks-chevron" />
      </button>
      {open ? (
        <section aria-label="Bookmarks in this game" className="game-bookmarks" id={panelId}>
          <BookmarkList
            bookmarks={marks.bookmarks}
            gameId={gameId}
            replayAvailable={replayAvailable}
            returnHash={returnHash}
            onReview={(bookmark) => void marks.review(bookmark)}
            onRemove={(bookmark) => void marks.remove(bookmark).catch(() => undefined)}
          />
          {status}
          {marks.error ? (
            <p className="bookmark-error" role="alert">
              {marks.error}
            </p>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
