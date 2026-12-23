import { SquarePen } from 'lucide-react';
import type { GameDetail } from '../api';
import { NOTE_MAX } from '../ai/coachNote';
import { GameReasons } from '../review/GameReasons';
import type { GameBookmarks as GameBookmarkState } from '../useGameBookmarks';
import type { GameNote } from '../useGameNote';
import { GameBookmarks } from './BookmarkList';

/**
 * Game Detail's "Review": what decided it (the Review page's reasons), the
 * note, and the game's replay bookmarks folded into one line. The note saves
 * on its own (see `useGameNote`); there is no Save button.
 */
export function YourTake({
  detail,
  notes,
  bookmarks,
  replayAvailable,
  bookmarkReturnHash,
  bookmarksOpen,
  eyebrow,
}: {
  detail: GameDetail;
  notes: GameNote;
  bookmarks: GameBookmarkState;
  replayAvailable: boolean;
  bookmarkReturnHash: string;
  /** Open the bookmark list at first (back from a bookmark's replay). */
  bookmarksOpen: boolean;
  /** Show "Review" when the AI Coach appears above it. */
  eyebrow: boolean;
}) {
  const gameId = detail.game.game_id;
  // The Review page's reasons: a loss gets its loss reasons, a win its win
  // reasons, a draw none; only from a database with its tables.
  const showReasons = Boolean(detail.reason_options) && (detail.game.outcome === 'loss' || detail.game.outcome === 'win');
  return (
    <div className={eyebrow ? 'coach-part coach-take coach-take-below' : 'coach-part coach-take'}>
      {eyebrow ? (
        <div className="coach-part-head">
          <h4 className="coach-eyebrow coach-eyebrow-take">
            <SquarePen aria-hidden="true" size={17} />
            Review
          </h4>
        </div>
      ) : null}
      {showReasons && detail.reason_options ? (
        <GameReasons
          bestOf={detail.game.best_of}
          gameId={gameId}
          nothingToLearn={detail.nothing_to_learn ?? false}
          options={detail.reason_options}
          reasons={detail.reasons ?? []}
          wins={detail.game.outcome === 'win'}
        />
      ) : null}
      <label className="coach-note-label">
        <span className="visually-hidden">Note</span>
        <textarea
          className="annotation-note coach-note"
          maxLength={NOTE_MAX}
          placeholder={
            eyebrow
              ? 'What do you think happened? Your note stays private unless you share it in Review options.'
              : 'What do you think happened?'
          }
          rows={3}
          value={notes.note}
          onBlur={() => void notes.save()}
          onChange={(event) => notes.setNote(event.target.value)}
        />
      </label>
      <div className="coach-take-row">
        <GameBookmarks
          defaultOpen={bookmarksOpen}
          gameId={gameId}
          marks={bookmarks}
          replayAvailable={replayAvailable}
          returnHash={bookmarkReturnHash}
        />
        <NoteStatus notes={notes} />
      </div>
    </div>
  );
}

/** Saving, Saved, or the failure in words: quiet, under the note. */
function NoteStatus({ notes }: { notes: GameNote }) {
  if (notes.status === 'error') {
    return (
      <span className="annotation-status annotation-status-error" role="alert">
        Save failed — {notes.error || 'is the dashboard server running?'}
      </span>
    );
  }
  return (
    <span className="annotation-status coach-note-status" role="status">
      {notes.status === 'saving' ? 'Saving…' : notes.status === 'saved' ? 'Saved' : ''}
    </span>
  );
}
