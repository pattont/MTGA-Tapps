import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  cleanDeckType,
  composeDeckName,
  deckColorWord,
  EDITOR_COLORS,
  editorColors,
  foldName,
  MAX_TYPE_LENGTH,
  typeSuggestions,
} from '../deckNames';

export interface DeckNameEditorProps {
  /** The colours shown now, as WUBRG letters; the toggles start from them. */
  colors: string;
  /** The type shown now; the type box starts from it. */
  type: string;
  /** The format's types, most played first. */
  types: string[];
  /** Types the player has used, offered after the format's. */
  usedTypes?: string[];
  /** A short list for the selected colors. Search and Show all keep the full list. */
  suggestionsForColors?: (colors: string) => string[];
  saveLabel: string;
  /** Shown above the buttons; a function is given the name the choice reads as. */
  note?: ReactNode | ((name: string) => ReactNode);
  onSave(colors: string, type: string): Promise<void> | void;
  onCancel(): void;
  /** "Use the automatic name again"; the link shows only when this is given. */
  onReset?(): Promise<void> | void;
}

/** Suggestions shown before "Show all". */
const FIRST_SUGGESTIONS = 8;
const typeOrder = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'The name could not be saved.';
}

/**
 * Colours and a type, the two parts of an opponent deck name: five colour
 * toggles, a type box with suggestions that narrow as the player types, and a
 * line saying what the name will read.
 */
export function DeckNameEditor({
  colors: initialColors,
  type: initialType,
  types,
  usedTypes = [],
  suggestionsForColors,
  saveLabel,
  note,
  onSave,
  onCancel,
  onReset,
}: DeckNameEditorProps) {
  const [colors, setColors] = useState(() => editorColors(initialColors));
  const [type, setType] = useState(initialType);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const typeId = useId();
  const hintId = useId();

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const cleaned = cleanDeckType(type);
  const query = foldName(cleaned);
  const tooLong = cleaned.length > MAX_TYPE_LENGTH;
  const preferred = suggestionsForColors?.(colors) ?? [];
  const all = typeSuggestions([...preferred, ...types], usedTypes);
  const matches = query ? all.filter((item) => foldName(item).includes(query)) : all;
  const exact = all.some((item) => foldName(item) === query);
  const shortlist = !query && preferred.length > 0;
  const shown = showAll
    ? [...matches].sort(typeOrder.compare)
    : matches.slice(0, shortlist ? preferred.length : FIRST_SUGGESTIONS);
  const name = composeDeckName(colors, cleaned || '…');
  let hint = 'Common types. Click one, or type your own:';
  if (showAll) {
    hint = query ? 'Matching types, A–Z.' : 'All types, A–Z. Pick a type or enter your own.';
  } else if (shortlist) {
    hint = `Suggested for ${deckColorWord(colors)}. Pick a type or enter your own.`;
  } else if (query) {
    hint = matches.length
      ? 'Matching types you can click, or keep typing your own:'
      : 'Not on the list. That is fine:';
  }

  function toggle(letter: string) {
    if (suggestionsForColors) setShowAll(false);
    setColors((current) => editorColors(current.includes(letter) ? current.replace(letter, '') : current + letter));
  }

  function pick(next: string) {
    setType(next);
    setShowAll(false);
    inputRef.current?.focus({ preventScroll: true });
  }

  async function run(action: () => Promise<void> | void) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (exc: unknown) {
      setError(messageOf(exc));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="deck-name-editor"
      onSubmit={(event) => {
        event.preventDefault();
        if (cleaned && !tooLong && !busy) {
          void run(() => onSave(colors, cleaned));
        }
      }}
    >
      <div className="deck-name-editor-row">
        <span className="deck-name-editor-label" id={`${typeId}-colors`}>
          Colors
        </span>
        <div className="deck-name-editor-colors" role="group" aria-labelledby={`${typeId}-colors`}>
          {EDITOR_COLORS.map((color) => (
            <button
              key={color.letter}
              type="button"
              className="deck-name-editor-color"
              aria-label={color.name}
              aria-pressed={colors.includes(color.letter)}
              title={color.name}
              disabled={busy}
              onClick={() => toggle(color.letter)}
            >
              <img alt="" src={`/icons/${color.letter}.svg`} width={20} height={20} />
            </button>
          ))}
        </div>
        <span className="deck-name-editor-word">{deckColorWord(colors)}</span>
      </div>
      <div className="deck-name-editor-row">
        <label className="deck-name-editor-label" htmlFor={typeId}>
          Type
        </label>
        <input
          ref={inputRef}
          id={typeId}
          className="deck-name-editor-type"
          type="text"
          value={type}
          maxLength={MAX_TYPE_LENGTH}
          autoComplete="off"
          spellCheck={false}
          placeholder={suggestionsForColors ? 'Search or enter a type' : 'Type anything: Auras, Flash, Discard…'}
          aria-describedby={hintId}
          disabled={busy}
          onChange={(event) => {
            setType(event.target.value);
            setShowAll(false);
          }}
        />
      </div>
      <p className="deck-name-editor-hint" id={hintId}>
        {hint}
      </p>
      <div className="deck-name-editor-suggestions" role="group" aria-label="Type suggestions">
        {query && !exact ? (
          <button type="button" className="deck-name-editor-suggestion deck-name-editor-suggestion-new" disabled={busy} onClick={() => pick(cleaned)}>
            Use “{cleaned}”
          </button>
        ) : null}
        {shown.map((item) => (
          <button
            key={item}
            type="button"
            className={
              foldName(item) === query
                ? 'deck-name-editor-suggestion deck-name-editor-suggestion-picked'
                : 'deck-name-editor-suggestion'
            }
            aria-pressed={foldName(item) === query}
            disabled={busy}
            onClick={() => pick(item)}
          >
            {item}
          </button>
        ))}
        {matches.length > shown.length || (showAll && shortlist) ? (
          <button
            type="button"
            className="deck-name-editor-suggestion deck-name-editor-suggestion-more"
            disabled={busy}
            onClick={() => setShowAll(!showAll)}
          >
            {showAll ? 'Show suggestions' : `Show all ${matches.length}`}
          </button>
        ) : null}
      </div>
      <p className="deck-name-editor-preview" aria-live="polite">
        Will read: <b>{name}</b>
      </p>
      {tooLong ? (
        <p className="deck-name-editor-error" role="alert">
          A type can be at most {MAX_TYPE_LENGTH} characters.
        </p>
      ) : null}
      {note ? <div className="deck-name-editor-note">{typeof note === 'function' ? note(name) : note}</div> : null}
      {error ? (
        <p className="deck-name-editor-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="deck-name-editor-actions">
        <button type="submit" className="deck-name-editor-save" disabled={busy || !cleaned || tooLong}>
          {saveLabel}
        </button>
        <button type="button" className="deck-name-editor-cancel" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        {onReset ? (
          <button type="button" className="deck-name-editor-reset" disabled={busy} onClick={() => void run(onReset)}>
            Use the automatic name again
          </button>
        ) : null}
      </div>
    </form>
  );
}
