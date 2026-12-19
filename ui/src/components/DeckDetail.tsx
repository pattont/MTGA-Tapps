import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { ChevronDown, Download, GitCompareArrows, Pencil, Trash2, Undo2 } from 'lucide-react';
import type { DeckCollection, DeckRecord, ManagedCard, ManagedDeckDetail } from '../deckManagerApi';
import { DeckRecordBadge } from './DeckRecordBadge';
import { formatDateTime } from '../format';
import { DeckCompare, type CompareSide } from './DeckCompare';
import { DeckCardLists } from './DeckCardLists';
import { ColorPips } from './ColorPips';
import { deckFormatLabel } from '../deckFormatLabel';
import { ArenaDates } from './ArenaDates';

const count = (cards: ManagedCard[]) => cards.reduce((sum, card) => sum + card.quantity, 0);

/** The close button and Arena actions are in the parent dialog's header. */
export interface DeckEditGuard {
  dirty: boolean;
  beforeLeaving: (proceed: () => void) => void;
}

export interface DeckDetailProps {
  ref: Ref<DeckEditGuard>;
  detail: ManagedDeckDetail;
  /** Tracked-game record over every Arena deck this has been; null when never played. */
  record?: DeckRecord | null;
  busy: boolean;
  collections: DeckCollection[];
  statusPills: ReactNode;
  onCollection: (collectionId: string | null) => void;
  onRevision: (revisionId: string) => void;
  onSaveMetadata: (notes: string) => Promise<void>;
  onEditRevision: () => void;
  onDownload: () => void;
  onTrash: () => void;
  onRestoreFromTrash: () => void;
  onDeletePermanently: () => void;
}

/** Body of the saved-deck dialog: summary, controls, a compact card grid, then notes. */
export function DeckDetail({
  ref, detail, record, busy, collections, statusPills, onCollection, onRevision, onSaveMetadata,
  onEditRevision, onDownload, onTrash, onRestoreFromTrash, onDeletePermanently,
}: DeckDetailProps) {
  const [baseline, setBaseline] = useState('');
  const [draft, setDraft] = useState<string | null>(null);
  const notes = draft ?? detail.notes;
  const dirty = notes !== detail.notes;
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [saveError, setSaveError] = useState('');
  const warning = useRef<HTMLDialogElement>(null);

  function beforeLeaving(proceed: () => void) {
    if (!dirty) return proceed();
    setPending(() => proceed);
    warning.current?.showModal();
  }
  useImperativeHandle(ref, () => ({ dirty, beforeLeaving }));

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function keepEditing() {
    warning.current?.close();
    setPending(null);
  }

  function finishEditing() {
    setDraft(null);
    setSaveError('');
    if (pending) {
      keepEditing();
      pending();
    }
  }

  async function save() {
    setSaveError('');
    try {
      await onSaveMetadata(notes);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save notes.');
      return;
    }
    finishEditing();
  }
  const cards = detail.deck.cards;
  const main = cards.filter((card) => card.section === 'Deck');
  const sideboard = cards.some((card) => card.section === 'Sideboard')
    ? { cards: cards.filter((card) => card.section === 'Sideboard') } : undefined;
  const revisions = detail.revisions;
  const index = revisions.findIndex(r => r.id === detail.revision_id);
  const revision = revisions[index];
  const other = revisions.find(r => r.id === baseline && r.id !== revision?.id);
  const side = (r: ManagedDeckDetail['revisions'][number]): CompareSide => ({
    key: r.id, name: 'Revision ' + (revisions.length - revisions.indexOf(r)),
    summary: formatDateTime(r.created_at), art: <GitCompareArrows />,
    source: { kind: 'saved', id: detail.id, version: r.id },
    loaded: r === revision ? { cards, facts: detail.card_info } : undefined,
  });
  const summary = [
    deckFormatLabel(detail.deck.format_name) || 'Any format',
    `${count(main)} cards`,
    sideboard ? `${count(sideboard.cards)} sideboard` : null,
    detail.deck.completeness === 'main_only' ? 'Available piles only' : null,
  ].filter(Boolean).join(' · ');

  return (
    <div className="deck-detail">
      <div className="deck-detail-summary">
        <p><ColorPips colors={detail.colors} size={16} />{summary}</p>
        {statusPills}
      </div>
      <ArenaDates modified={detail.arena_modified} played={detail.arena_played} asOfBackup />
      <DeckRecordBadge record={record} className="deck-record-dialog" />

      <div className="deck-detail-controls">
        {!detail.trashed_at ? (
          <label>Collection
            <select aria-label="Deck collection" disabled={busy} value={detail.collection_id ?? ''} onChange={(event) => onCollection(event.target.value || null)}>
              <option value="">Unsorted</option>
              {collections.map((collection) => <option key={collection.id} value={collection.id}>{collection.name}</option>)}
            </select>
          </label>
        ) : null}
        <label>Revision
          <select aria-label="Saved revision" disabled={busy} value={detail.revision_id} onChange={(event) => {
            const next = event.target.value;
            beforeLeaving(() => onRevision(next));
          }}>
            {detail.revisions.map((r) => <option key={r.id} value={r.id}>{formatDateTime(r.created_at)}{r.id === detail.current_revision_id ? ' · Latest' : ''}</option>)}
          </select>
        </label>
        {other && <label>Compare with
          <select aria-label="Compare with" value={other.id} onChange={event => setBaseline(event.target.value)}>
            {revisions.map((r, i) => r !== revision && <option key={r.id} value={r.id}>Revision {revisions.length - i} · {formatDateTime(r.created_at)}</option>)}
          </select>
        </label>}
        <div className="deck-detail-secondary">
          {revision && revisions.length > 1 && <button type="button" aria-pressed={Boolean(other)}
            onClick={() => setBaseline(other ? '' : (revisions[index + 1] ?? revisions[index - 1]).id)}>
            <GitCompareArrows size={16} /> {other ? 'Show deck list' : 'Compare revisions'}
          </button>}
          <button type="button" disabled={busy} onClick={onDownload} title={detail.native_restorable ? 'Download a .tappsdeck file with cards, styles and art' : 'Download this deck list as a .tappsdeck file'}><Download size={16} /> Download backup</button>
          {!detail.trashed_at ? <button type="button" disabled={busy} onClick={() => beforeLeaving(onEditRevision)}><Pencil size={16} /> Edit as new revision</button> : null}
          {detail.trashed_at ? <>
            <button type="button" disabled={busy} onClick={() => beforeLeaving(onRestoreFromTrash)}><Undo2 size={16} /> Restore from trash</button>
            <button type="button" className="deck-manager-delete" disabled={busy} onClick={() => beforeLeaving(onDeletePermanently)}><Trash2 size={16} /> Delete permanently</button>
          </> : <button type="button" className="deck-detail-trash" disabled={busy} onClick={() => beforeLeaving(onTrash)}><Trash2 size={16} /> Move to trash</button>}
        </div>
      </div>
      {revision && revision.id !== detail.current_revision_id ? <p className="deck-detail-note">Viewing an earlier revision saved {formatDateTime(revision.created_at)}.</p> : null}

      {other && revision ? <DeckCompare sides={[side(other), side(revision)]} />
        : <DeckCardLists cards={cards} facts={detail.card_info} />}

      <details className="deck-detail-notes" open={Boolean(detail.notes) || undefined}>
        <summary>
          <ChevronDown size={16} aria-hidden="true" />Deck Info
        </summary>
        <div className="deck-detail-notes-body">
          <label>Notes<textarea value={notes} disabled={busy} onChange={(event) => setDraft(event.target.value)} rows={3} placeholder="Matchups, sideboard plans, changes to try…" /></label>
          <div className="deck-detail-notes-actions">
            {dirty ? <button type="button" disabled={busy} onClick={finishEditing}>Discard</button> : null}
            <button type="button" className="deck-manager-add" disabled={busy || !dirty} onClick={() => void save()}>Save notes</button>
          </div>
          {!pending && saveError && <p role="alert" className="deck-manager-error">{saveError}</p>}
        </div>
      </details>
      <dialog ref={warning} className="deck-manager-modal deck-unsaved" aria-labelledby="deck-unsaved-title"
        aria-describedby="deck-unsaved-message" onCancel={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!busy) keepEditing();
        }}>
        <h3 id="deck-unsaved-title">Save changes to notes?</h3>
        <p id="deck-unsaved-message">You have unsaved changes for <strong>{detail.name}</strong>. Discarding them will leave the saved notes unchanged.</p>
        {pending && saveError && <p role="alert" className="deck-manager-error">{saveError}</p>}
        <div className="deck-manager-toolbar">
          <button type="button" disabled={busy} onClick={keepEditing}>Keep editing</button>
          <button type="button" className="deck-manager-delete" disabled={busy} onClick={finishEditing}>Discard changes</button>
          <button type="button" className="deck-manager-add" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save and continue'}</button>
        </div>
      </dialog>
    </div>
  );
}
