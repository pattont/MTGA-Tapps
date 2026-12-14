import { useState } from 'react';
import { X } from 'lucide-react';
import { reasonSettingsHash, TAGS_NOTE_STORAGE_KEY, tagsConvertedText } from './reasonSettings';
import type { ReviewData, ReviewSide } from './reviewApi';

function wasClosed(): boolean {
  try {
    return window.localStorage.getItem(TAGS_NOTE_STORAGE_KEY) === 'closed';
  } catch {
    return false;
  }
}

/**
 * Once after the update that turned the old tags into reasons: how many there
 * are and where to tidy them. Closed, it stays closed (this browser).
 */
export function TagsConvertedNote({ converted, side }: { converted: ReviewData['tags_converted']; side: ReviewSide }) {
  const [closed, setClosed] = useState(wasClosed);
  const text = tagsConvertedText(converted);
  if (!text || closed) return null;
  return (
    <div className="review-tags-note" role="note">
      <p>
        <b>{text}</b> A tag used on fewer than 3 games is hidden: it stays on its games and is still counted.{' '}
        <a className="review-tags-note-link" href={reasonSettingsHash(side)}>
          Tidy them in Settings
        </a>
      </p>
      <button
        aria-label="Close this note"
        className="review-tags-note-close"
        type="button"
        onClick={() => {
          setClosed(true);
          try {
            window.localStorage.setItem(TAGS_NOTE_STORAGE_KEY, 'closed');
          } catch {
            // A private window: closed for this page only.
          }
        }}
      >
        <X aria-hidden="true" />
      </button>
    </div>
  );
}
