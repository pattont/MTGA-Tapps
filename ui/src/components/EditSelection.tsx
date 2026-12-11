import { useEffect, type ReactNode } from 'react';
import { Pencil, Trash2, X } from 'lucide-react';

/** The Edit button on a list page's filter row (All Games, All Decks). */
export function EditButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button className="deck-neutral-button edit-mode-button" type="button" disabled={disabled} onClick={onClick}>
      <Pencil aria-hidden="true" />
      Edit
    </button>
  );
}

/**
 * Edit mode's bar, in place of the filter row: Select none, the count, Select
 * all on this page, the page's own `actions` for the ticked rows (All Games'
 * Games Report), the red Delete and Done. Esc leaves edit mode too, unless
 * a dialog is open (it closes the dialog instead).
 */
export function SelectionBar({
  label,
  count,
  countText,
  note,
  emptyText,
  canSelectPage,
  deleteText,
  actions,
  busy = false,
  onSelectNone,
  onSelectPage,
  onDelete,
  onDone,
}: {
  /** The toolbar's name for screen readers, e.g. "Selected games". */
  label: string;
  count: number;
  countText: string;
  /** A second, quieter line (Best-of-3 matches pulled in). */
  note?: ReactNode;
  /** What the bar says with nothing ticked. */
  emptyText: string;
  canSelectPage: boolean;
  deleteText: string;
  /** More buttons for the ticked rows, shown before Delete while any is ticked. */
  actions?: ReactNode;
  busy?: boolean;
  onSelectNone: () => void;
  onSelectPage: () => void;
  onDelete: (opener: HTMLElement) => void;
  onDone: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      onDone();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onDone]);

  return (
    <div className="edit-bar" role="toolbar" aria-label={label}>
      {count ? (
        <>
          <button
            type="button"
            className="edit-bar-clear"
            aria-label="Select none"
            title="Select none"
            disabled={busy}
            onClick={onSelectNone}
          >
            <X size={16} aria-hidden="true" />
          </button>
          <div className="edit-bar-count">
            <strong>{countText}</strong>
            {note ? <span className="edit-bar-note">{note}</span> : null}
          </div>
        </>
      ) : (
        <span className="edit-bar-empty">{emptyText}</span>
      )}
      {canSelectPage ? (
        <button type="button" className="edit-bar-link" disabled={busy} onClick={onSelectPage}>
          Select all on this page
        </button>
      ) : null}
      <div className="edit-bar-actions">
        {count ? actions : null}
        {count ? (
          <button
            type="button"
            className="danger-button"
            disabled={busy}
            onClick={(event) => onDelete(event.currentTarget)}
          >
            <Trash2 size={16} aria-hidden="true" />
            {deleteText}
          </button>
        ) : null}
        <button type="button" className="deck-neutral-button edit-bar-done" disabled={busy} onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}
