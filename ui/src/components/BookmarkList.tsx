import { Bookmark, Play, X } from 'lucide-react';
import { bookmarkCountText, bookmarkReplayHash, bookmarkTimeText, type ReplayBookmark } from '../bookmarks';
import type { GameBookmarks } from '../useGameBookmarks';

/**
 * A game's replay bookmarks as a list: the turn, the time, the note, and Open
 * in replay at that moment (teal, a replay affordance, hidden below 900 px
 * like every replay link; the list itself still shows). Gold is the player's
 * mark. The game page adds Remove; the Review page's Game details opens the
 * replay in a new tab.
 */
export function BookmarkList({
  gameId,
  bookmarks,
  returnHash,
  replayAvailable,
  newTab = false,
  onRemove,
}: {
  gameId: string;
  bookmarks: readonly ReplayBookmark[];
  returnHash: string;
  replayAvailable: boolean;
  newTab?: boolean;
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
                {bookmark.note ?? 'No note'}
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

/** The heading line of a bookmark block: the icon, its title and the count. */
export function BookmarkHeading({ id, count, title = 'Bookmarks' }: { id: string; count: number; title?: string }) {
  return (
    <h4 className="bookmark-heading" id={id}>
      <Bookmark aria-hidden="true" />
      {title}
      <span className="bookmark-count" title={bookmarkCountText(count)}>
        {count}
      </span>
    </h4>
  );
}

/**
 * Game Detail's Bookmarks, in Notes & Tags: the list with Remove (and Undo for
 * a few seconds) when the game has any; a one-line hint when it has a replay
 * and none; nothing without the table or a replay.
 */
export function GameBookmarks({
  gameId,
  marks,
  returnHash,
  replayAvailable,
}: {
  gameId: string;
  marks: GameBookmarks;
  returnHash: string;
  replayAvailable: boolean;
}) {
  if (!marks.ready) return null;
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
      <div className="game-bookmarks game-bookmarks-empty">
        {status}
        {replayAvailable ? (
          <p className="bookmark-hint replay-wide-only">
            <Bookmark aria-hidden="true" />
            Bookmark moments while watching the replay.
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <section aria-labelledby="game-bookmarks-title" className="game-bookmarks">
      <BookmarkHeading count={marks.bookmarks.length} id="game-bookmarks-title" title="Bookmarks in this game" />
      <BookmarkList
        bookmarks={marks.bookmarks}
        gameId={gameId}
        replayAvailable={replayAvailable}
        returnHash={returnHash}
        onRemove={(bookmark) => void marks.remove(bookmark).catch(() => undefined)}
      />
      {status}
      {marks.error ? (
        <p className="bookmark-error" role="alert">
          {marks.error}
        </p>
      ) : null}
    </section>
  );
}
