import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { searchColorOptions, type ColorOption } from '../colorOptions';
import { ColorPips } from './ColorPips';

/**
 * A color-combination picker that shows the mana symbols, which a native
 * select cannot: a button that opens a search box over a list of "symbols,
 * name, count", most used first. Typing narrows the list by name or by color
 * ("gol", "green"); Enter takes the first match, Up and Down move through the
 * list, Esc closes it and returns to the button.
 */
export function ColorSelect({
  label,
  anyLabel = 'Any colors',
  unit = 'game',
  value,
  options,
  disabled = false,
  onChange,
}: {
  /** The picker's name for screen readers, e.g. "Your colors". */
  label: string;
  anyLabel?: string;
  /** What each choice's number counts, in the singular: "game" or "deck". */
  unit?: string;
  /** WUBRG letters, '' for any. */
  value: string;
  options: ColorOption[];
  /** The page is busy: the button cannot be opened. */
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const current = options.find((option) => option.value === value) ?? null;

  useEffect(() => {
    if (!open) {
      return;
    }
    searchRef.current?.focus();
    const onDocPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocPointerDown);
    return () => document.removeEventListener('mousedown', onDocPointerDown);
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    setQuery('');
    if (refocus) triggerRef.current?.focus();
  };
  const shown = searchColorOptions(options, query);
  const searching = query.trim() !== '';
  const select = (next: string) => {
    onChange(next);
    close(true);
  };

  function onPopupKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    const buttons = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const inSearch = document.activeElement === searchRef.current;
    if (event.key === 'Enter' && inSearch) {
      // Enter in the search box takes the first match.
      event.preventDefault();
      if (searching && shown.length) select(shown[0].value);
      return;
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key) && (inSearch || !['Home', 'End'].includes(event.key))) {
      return;
    }
    event.preventDefault();
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowUp' && at <= 0) {
      searchRef.current?.focus();
      return;
    }
    const next =
      event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : at + (event.key === 'ArrowDown' ? 1 : -1);
    buttons[Math.min(Math.max(next, 0), buttons.length - 1)]?.focus();
  }

  return (
    <div className="deck-select color-select" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="deck-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        aria-label={`${label}: ${current ? current.label : anyLabel}`}
        onClick={() => {
          setQuery('');
          setOpen((was) => !was);
        }}
      >
        <span className="color-select-value">
          {current ? <ColorPips colors={current.value} size={16} /> : null}
          <span className="color-select-name">{current ? current.label : anyLabel}</span>
        </span>
        <span className="deck-select-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open ? (
        <div className="deck-select-popup color-select-popup" onKeyDown={onPopupKeyDown}>
          <input
            ref={searchRef}
            type="search"
            placeholder="Search colors"
            aria-label={`Search ${label.toLocaleLowerCase()}`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ul ref={listRef} role="listbox" aria-label={label}>
            {searching ? null : (
              <li>
                <button
                  type="button"
                  className={value ? 'deck-select-option color-select-option' : 'deck-select-option color-select-option deck-select-option-active'}
                  role="option"
                  aria-selected={!value}
                  onClick={() => select('')}
                >
                  <span className="color-select-name">{anyLabel}</span>
                </button>
              </li>
            )}
            {shown.map((option) => (

              <li key={option.value}>
                <button
                  type="button"
                  className={
                    option.value === value
                      ? 'deck-select-option color-select-option deck-select-option-active'
                      : 'deck-select-option color-select-option'
                  }
                  role="option"
                  aria-selected={option.value === value}
                  aria-label={`${option.label}, ${option.games} ${option.games === 1 ? unit : `${unit}s`}`}
                  onClick={() => select(option.value)}
                >
                  <ColorPips colors={option.value} size={16} />
                  <span className="color-select-name">{option.label}</span>
                  <span className="color-select-games" aria-hidden="true">
                    {option.games.toLocaleString()}
                  </span>
                </button>
              </li>
            ))}
            {searching && shown.length === 0 ? <li className="deck-select-empty">No colors match</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
