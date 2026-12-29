import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, Plus } from 'lucide-react';
import type { ReasonOption } from './reviewApi';
import { ownReasonSuggestions, type OfferedChip, type ReasonSuggestion } from './reviewModel';

/**
 * "What decided it?": one button per reason, pressed when picked. A reason
 * the tracker's Draw Status points at says so, and is never picked for you.
 */
export function ReasonChips({
  chips,
  labelledBy,
  disabled = false,
  small = false,
  onToggle,
}: {
  chips: OfferedChip[];
  /** The id of the visible question the chips answer. */
  labelledBy: string;
  disabled?: boolean;
  small?: boolean;
  onToggle: (label: string, on: boolean) => void;
}) {
  return (
    <div aria-labelledby={labelledBy} className="review-chips" role="group">
      {chips.map((chip) => {
        const classes = ['review-chip'];
        if (small) classes.push('review-chip-small');
        if (chip.own) classes.push('review-chip-own');
        if (chip.picked) classes.push('review-chip-on');
        if (chip.suggested) classes.push('review-chip-suggested');
        if (chip.detectedScrew) classes.push('review-chip-screw');
        return (
          <button
            key={chip.label}
            aria-pressed={chip.picked}
            className={classes.join(' ')}
            disabled={disabled}
            title={chip.suggested ? 'The tracker saw this in the game: pick it if you agree' : undefined}
            type="button"
            onClick={() => onToggle(chip.label, !chip.picked)}
          >
            {chip.picked ? <Check aria-hidden="true" className="review-chip-check" /> : null}
            {chip.label}
            {chip.suggested ? <small className="review-chip-hint">tracker saw this</small> : null}
          </button>
        );
      })}
    </div>
  );
}

function addLabel(wins: boolean) {
  return wins ? 'Add win reason' : 'Add loss reason';
}

export function AddReasonButton({ wins, small = false, onClick }: {
  wins: boolean;
  small?: boolean;
  onClick: () => void;
}) {
  return (
    <button className={`review-chip review-chip-add${small ? ' review-chip-small' : ''}`} type="button" onClick={onClick}>
      <Plus aria-hidden="true" />
      {addLabel(wins)}
    </button>
  );
}

/** Suggest existing reasons from this outcome before offering a new one. */
export function OwnReasonPicker({
  options,
  picked,
  onPick,
  onClose,
  wins,
}: {
  options: readonly ReasonOption[];
  /** Reasons the game already has: not offered again. */
  picked: readonly string[];
  onPick: (choice: ReasonSuggestion) => Promise<void>;
  onClose: () => void;
  wins: boolean;
}) {
  const id = useId().replace(/:/gu, '');
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const suggestions = ownReasonSuggestions(text, options, picked);
  const listId = `own-reason-list-${id}`;
  const current = suggestions[Math.min(active, suggestions.length - 1)];

  async function choose(choice: ReasonSuggestion | undefined) {
    if (!choice || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onPick(choice);
      onClose();
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The reason was not saved.');
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => Math.min(index + 1, Math.max(0, suggestions.length - 1)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void choose(current);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  }

  return (
    <div className="review-own">
      <label className="review-own-label" htmlFor={`own-reason-${id}`}>
        {addLabel(wins)} <small>{wins ? 'Available for wins only.' : 'Available for losses only.'}</small>
      </label>
      <div className="review-own-row">
        <input
          ref={inputRef}
          aria-activedescendant={current ? `${listId}-${suggestions.indexOf(current)}` : undefined}
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded={suggestions.length > 0}
          autoComplete="off"
          // Start typing as soon as the picker opens.
          autoFocus
          className="review-own-input"
          disabled={busy}
          id={`own-reason-${id}`}
          maxLength={60}
          placeholder="Type a reason"
          role="combobox"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setActive(0);
            setError(null);
          }}
          onKeyDown={onKeyDown}
        />
        <button className="review-button review-button-ghost" type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
      {suggestions.length > 0 ? (
        <ul aria-label="Reasons" className="review-own-list" id={listId} role="listbox">
          {suggestions.map((choice, index) => (
            <li
              key={`${choice.kind}-${choice.label}`}
              aria-selected={choice === current}
              className={choice === current ? 'review-own-option review-own-option-active' : 'review-own-option'}
              id={`${listId}-${index}`}
              role="option"
              onClick={() => void choose(choice)}
              onMouseEnter={() => setActive(index)}
            >
              <b>{choice.kind === 'new' ? `Add "${choice.label}" to ${wins ? 'wins' : 'losses'}` : choice.label}</b>
              <span>{choice.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p className="review-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
