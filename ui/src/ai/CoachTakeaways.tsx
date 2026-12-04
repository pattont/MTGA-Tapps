import { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import type { NoteAppendOutcome } from '../useGameNote';
import { NOTE_MAX, noteHolds } from './coachNote';
import { TurnText } from './ReviewParts';

type Result = 'busy' | 'too-long' | 'error';

/**
 * The answer's takeaways, each with "Add to my note": the takeaway goes on a
 * line of its own at the end of the note and is saved at once. A takeaway
 * already in the note reads "Added"; one that would push the note past its
 * cap adds nothing and says so.
 */
export function CoachTakeaways({
  items,
  note,
  onAdd,
  onShowTurn,
}: {
  items: string[];
  /** The note as it stands. */
  note: string;
  onAdd: (text: string) => Promise<NoteAppendOutcome>;
  onShowTurn: (turn: number) => void;
}) {
  const [results, setResults] = useState<Record<number, Result>>({});

  async function add(index: number, text: string) {
    setResults((current) => ({ ...current, [index]: 'busy' }));
    const outcome = await onAdd(text);
    setResults((current) => {
      const next = { ...current };
      if (outcome === 'too-long' || outcome === 'error') next[index] = outcome;
      else delete next[index];
      return next;
    });
  }

  return (
    <div className="coach-takeaways">
      <h5 className="coach-subhead">Take away</h5>
      <ol className="so-takeaways">
        {items.map((item, index) => {
          const added = noteHolds(note, item);
          const result = results[index];
          return (
            <li key={index}>
              <div className="coach-takeaway">
                <span className="coach-takeaway-text">
                  <TurnText text={item} onShowTurn={onShowTurn} />
                </span>
                <span className="coach-takeaway-action">
                  {added ? (
                    <span className="coach-added">
                      <Check aria-hidden="true" />
                      Added
                    </span>
                  ) : (
                    <button
                      aria-label={`Add to my note: ${item}`}
                      className="so-button so-button-small coach-add"
                      disabled={result === 'busy'}
                      type="button"
                      onClick={() => void add(index, item)}
                    >
                      <Plus aria-hidden="true" />
                      Add to my note
                    </button>
                  )}
                  {!added && result === 'too-long' ? (
                    <span className="coach-add-note" role="status">
                      Your note would pass {NOTE_MAX.toLocaleString()} characters, so nothing was added.
                    </span>
                  ) : null}
                  {!added && result === 'error' ? (
                    <span className="coach-add-note coach-add-error" role="alert">
                      Not added: the note could not be saved.
                    </span>
                  ) : null}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
