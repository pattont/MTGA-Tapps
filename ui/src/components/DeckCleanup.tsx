import { useEffect, useState, type ReactNode } from 'react';
import { fetchCleanupDecks, type CleanupDeck } from '../deckManagerApi';
import { deckFormatLabel } from '../deckFormatLabel';
import { DeckModal } from './DeckModal';
import './deckCleanup.css';

const date = (day: string) => new Date(day + 'T00:00:00').toLocaleDateString(undefined, {
  day: 'numeric', month: 'short', year: 'numeric',
});

export function DeckCleanup({ scope, ids, filtered, slots, busy, blocked, onClose, onConfirm, returnFocus, feedback }: {
  returnFocus: HTMLElement | null;
  feedback: ReactNode;
  scope: 'arena' | 'saved';
  ids: string[];
  filtered: boolean;
  slots: { used: number; limit: number | null };
  busy: boolean;
  blocked: string;
  onClose: () => void;
  onConfirm: (decks: CleanupDeck[], backup: boolean) => void;
}) {
  // Freeze the tab's filters and roster count while the player reviews the list.
  const [initial] = useState(() => ({ ids: new Set(ids), slots }));
  const [rows, setRows] = useState<CleanupDeck[] | null>(null);
  const [error, setError] = useState('');
  const [days, setDays] = useState(180);
  const [keep, setKeep] = useState(new Set<string>());
  const [backup, setBackup] = useState(true);
  const [review, setReview] = useState(false);
  const [sort, setSort] = useState('oldest');
  const arena = scope === 'arena';
  const deleting = arena && !backup;

  useEffect(() => {
    const controller = new AbortController();
    fetchCleanupDecks(scope, controller.signal).then(({ decks }) => {
      if (!controller.signal.aborted) setRows(decks.filter(d => initial.ids.has(d.id)));
    }).catch((err: unknown) => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not read deck activity.');
    });
    return () => controller.abort();
  }, [scope, initial]);

  const listed = (rows ?? []).filter(d => d.idle_days >= days).sort((a, b) => {
    const byName = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    if (sort === 'name-asc') return byName;
    if (sort === 'name-desc') return -byName;
    return (sort === 'oldest' ? 1 : -1) * a.played.localeCompare(b.played) || byName;
  });
  const names = new Set<string>();
  const duplicates = new Set<string>();
  for (const d of listed) {
    if (names.has(d.name)) duplicates.add(d.name);
    names.add(d.name);
  }
  const selected = listed.filter(d => !keep.has(d.id));
  const n = selected.length;
  const count = n + (n === 1 ? ' deck' : ' decks');
  const { used, limit } = initial.slots;
  const capacity = limit ? '/' + limit : '';

  const question = deleting ? `Delete ${count} from Arena without a backup?`
    : arena ? `Move ${count} out of Arena?` : `Move ${count} to Trash?`;
  return <DeckModal key={review ? 'confirm' : 'choose'} busy={busy} returnFocus={returnFocus}
    className="deck-cleanup-modal" onClose={onClose}
    title={review ? question : arena ? 'Clean up Arena decks' : 'Clean up saved decks'}
    headerActions={<span className={`deck-cleanup-scope deck-cleanup-${scope}`}>{arena ? 'Arena' : 'Local'}</span>}>
    {feedback}
    {error ? <p role="alert">{error}</p> : !rows ? <p role="status">Checking deck activity…</p> : <div className="deck-cleanup">
      <p className={deleting ? 'deck-cleanup-warning' : undefined}>
        {deleting ? <><b>This can’t be undone.</b> No new copy goes to Saved Locally or Trash. Existing backups, cards and game history stay unchanged.</>
          : arena ? <>Tapps verifies an exact backup in <b>Saved Locally</b> before removing each deck from Arena.
            {review ? ' New backups go to Unsorted. Existing backups stay in their collections.' : ' You keep your cards and game history.'}</>
          : <>Selected decks, notes and revisions move to <b>Trash</b>. You can restore them there. Arena and your game history stay unchanged.</>}
      </p>
      {arena && !review && <label className="deck-cleanup-backup">
        <input type="checkbox" checked={backup} disabled={busy} onChange={e => setBackup(e.target.checked)} />
        Keep a local backup before deleting from Arena
      </label>}
      {!review && <div className="deck-cleanup-options">
        <label>Inactive for at least
          <select value={days} disabled={busy} onChange={e => setDays(Number(e.target.value))}>
            {[30, 90, 180, 365].map(value => <option key={value} value={value}>{value} days</option>)}
          </select>
        </label>
        <label>Sort by
          <select aria-label="Sort cleanup decks" value={sort} disabled={busy} onChange={e => setSort(e.target.value)}>
            <option value="oldest">Last played · Oldest first</option>
            <option value="newest">Last played · Newest first</option>
            <option value="name-asc">Deck name · A–Z</option>
            <option value="name-desc">Deck name · Z–A</option>
          </select>
        </label>
        <span>{filtered ? 'Current filters · ' : ''}{listed.length} eligible</span>
      </div>}
      {listed.length ? <div className="deck-cleanup-list" key={days + sort}>
        {!review && <label className="deck-cleanup-all">
          <input type="checkbox" aria-label="Select all listed decks" disabled={busy} checked={n === listed.length}
            ref={el => { if (el) el.indeterminate = n > 0 && n < listed.length; }}
            onChange={e => {
              const next = new Set(keep);
              for (const d of listed) {
                if (e.target.checked) next.delete(d.id);
                else next.add(d.id);
              }
              setKeep(next);
            }} /> Select all
        </label>}
        {(review ? selected : listed).map(d => {
          const info = <>
            <span><b>{d.name}</b><small>{[deckFormatLabel(d.format_name), d.collection, duplicates.has(d.name) && d.id.slice(0, 8)].filter(Boolean).join(' · ')}</small></span>
            <span>Last played {date(d.played)}<small>{d.source}{d.modified ? ' · Updated ' + date(d.modified) : ''}</small></span>
          </>;
          return review ? <div className="deck-cleanup-row" key={d.id}>{info}</div> :
            <label key={d.id} className="deck-cleanup-row">
              <input type="checkbox" checked={!keep.has(d.id)} disabled={busy}
                onChange={e => {
                  const next = new Set(keep);
                  if (e.target.checked) next.delete(d.id);
                  else next.add(d.id);
                  setKeep(next);
                }} />
              {info}
            </label>;
        })}
      </div> : <p className="deck-cleanup-empty">No decks match. {days > 30 ? 'Try a shorter period.' : 'No cleanup needed.'}</p>}
      {!review && <p className="deck-cleanup-hint">
        We use the latest play date from Arena and tracked games. We skip recent edits, unknown play dates and known favorites. Uncheck any decks you want to keep.
      </p>}
      {review && arena && <p className="deck-cleanup-hint">
        Keep Arena on Decks until cleanup finishes. {deleting && 'Tapps clears its temporary recovery copy once it verifies the deletion.'}
      </p>}
      {blocked && <p role="alert">{blocked}</p>}
      <div className="deck-manager-toolbar">
        <strong aria-live="polite">{n} selected{arena && <> · {used}{capacity} → {used - n}{capacity} slots used</>}</strong>
        {review ? <>
          {/* Put Back under the previous action so a double click cannot confirm deletion. */}
          <button key="confirm" className={arena && backup ? 'deck-manager-add' : 'deck-manager-delete'}
            disabled={busy || !!blocked || !n} onClick={() => onConfirm(selected, backup)}>
            {busy ? 'Working…' : deleting ? 'Delete without backup' : arena ? 'Move out of Arena' : 'Move to Trash'}
          </button>
          <button disabled={busy} onClick={() => setReview(false)}>Back</button>
        </> : <>
          <button disabled={busy} onClick={onClose}>Cancel</button>
          <button key="review" className="deck-manager-add" disabled={busy || !n}
            onClick={() => setReview(true)}>{arena ? 'Delete Selected' : 'Trash Selected'}</button>
        </>}
      </div>
    </div>}
  </DeckModal>;
}
