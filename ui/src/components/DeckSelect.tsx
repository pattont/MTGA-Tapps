import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

/** Room kept between the popup and the window's bottom edge, and the list's own bounds. */
const EDGE = 12;
const LIST_MAX = 300;
const LIST_MIN = 120;
/** The search box and the popup's padding above the list. */
const SEARCH_SPACE = 56;

/**
 * Deck picker with a search box at the top of its dropdown: deck lists get
 * long. Typing narrows the list; Enter in the search box takes the first
 * match; Up and Down move through the list (Home and End jump to its ends);
 * Esc closes the dropdown and returns to the button. Inside a modal dialog
 * Esc closes only the dropdown, never the dialog.
 *
 * `floating` draws the dropdown with fixed positioning under the button, so a
 * scrolling box around the picker (a dialog's body) cannot clip it.
 */
export function DeckSelect({
  value,
  decks,
  onChange,
  label = 'Deck filter',
  searchLabel = 'Search decks in filter',
  disabled = false,
  floating = false,
  id,
}: {
  value?: string;
  decks: string[];
  onChange: (deck?: string) => void;
  /** The button's name for screen readers. */
  label?: string;
  /** The search box's name for screen readers. */
  searchLabel?: string;
  disabled?: boolean;
  floating?: boolean;
  /** The button's id, for a label elsewhere on the page. */
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);

  const close = (refocus: boolean) => {
    setOpen(false);
    setQuery('');
    if (refocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) {
      return;
    }
    searchRef.current?.focus();
    const onDocPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        setQuery('');
      }
    };
    // A modal dialog around the picker would take Esc as "close the dialog":
    // while the dropdown is open, Esc is the dropdown's.
    const dialog = rootRef.current?.closest('dialog') ?? null;
    const onCancel = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
      setQuery('');
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', onDocPointerDown);
    document.addEventListener('keydown', onKeyDown);
    dialog?.addEventListener('cancel', onCancel, true);
    return () => {
      document.removeEventListener('mousedown', onDocPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      dialog?.removeEventListener('cancel', onCancel, true);
    };
  }, [open]);

  // A floating dropdown follows its button when the box around it scrolls or the window changes size.
  useLayoutEffect(() => {
    if (!open || !floating) {
      return;
    }
    const measure = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      const popup = popupRef.current;
      if (!rect || !popup) return;
      const top = rect.bottom + 4;
      const room = window.innerHeight - top - EDGE - SEARCH_SPACE;
      popup.style.top = `${Math.round(top)}px`;
      popup.style.left = `${Math.round(rect.left)}px`;
      popup.style.width = `${Math.round(Math.max(rect.width, 250))}px`;
      popup.style.setProperty('--deck-select-list-max', `${Math.round(Math.min(LIST_MAX, Math.max(LIST_MIN, room)))}px`);
    };
    measure();
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
    };
  }, [open, floating]);

  const trimmed = query.trim().toLocaleLowerCase();
  const filtered = trimmed ? decks.filter((deck) => deck.toLocaleLowerCase().includes(trimmed)) : decks;

  const select = (deck?: string) => {
    onChange(deck);
    close(true);
  };

  function onPopupKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      // Kept from the dialog around the picker: it would close too.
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
      if (trimmed && filtered.length) select(filtered[0]);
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
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : at + (event.key === 'ArrowDown' ? 1 : -1);
    buttons[Math.min(Math.max(next, 0), buttons.length - 1)]?.focus();
  }

  return (
    <div className="deck-select" ref={rootRef}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="deck-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        disabled={disabled}
        onClick={() => {
          setQuery('');
          setOpen((current) => !current);
        }}
      >
        <span className="deck-select-value">{value ?? 'All decks'}</span>
        <span className="deck-select-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open ? (
        <div
          className={floating ? 'deck-select-popup deck-select-popup-floating' : 'deck-select-popup'}
          ref={popupRef}
          onKeyDown={onPopupKeyDown}
        >
          <input
            ref={searchRef}
            type="search"
            placeholder="Search decks"
            aria-label={searchLabel}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ul ref={listRef} role="listbox" aria-label="Decks">
            <li>
              <button
                type="button"
                className={!value ? 'deck-select-option deck-select-option-active' : 'deck-select-option'}
                role="option"
                aria-selected={!value}
                onClick={() => select(undefined)}
              >
                All decks
              </button>
            </li>
            {filtered.map((deck) => (
              <li key={deck}>
                <button
                  type="button"
                  className={deck === value ? 'deck-select-option deck-select-option-active' : 'deck-select-option'}
                  role="option"
                  aria-selected={deck === value}
                  onClick={() => select(deck)}
                >
                  {deck}
                </button>
              </li>
            ))}
            {filtered.length === 0 ? <li className="deck-select-empty">No decks match</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
