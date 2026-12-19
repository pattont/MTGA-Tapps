import { useEffect, useId, useState } from 'react';
import { Check, NotebookPen, Plus } from 'lucide-react';
import { NOTE_MAX } from '../../ai/coachNote';
import { DeckModal } from '../../components/DeckModal';
import { OwnReasonPicker, ReasonChips } from '../../review/ReasonChips';
import { offeredChips, toggledReasons } from '../../review/reviewModel';
import { readGameNotes, saveGameNotes, type GameNotes } from '../gameNotes';

interface Props {
  gameId: string;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}

export function ReplayGameNotes({ gameId, open, onOpen, onClose }: Props) {
  const [button, setButton] = useState<HTMLButtonElement | null>(null);

  return (
    <>
      <button
        className="replay-btn replay-notes-btn replay-wide-only"
        type="button"
        aria-keyshortcuts="N"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Game notes and reasons (N)"
        ref={setButton}
        onClick={onOpen}
      >
        <NotebookPen size={14} aria-hidden="true" /> Notes
      </button>
      {open && <GameNotesDialog gameId={gameId} button={button} onClose={onClose} />}
    </>
  );
}

function GameNotesDialog({ gameId, button, onClose }: {
  gameId: string;
  button: HTMLButtonElement | null;
  onClose: () => void;
}) {
  const [saved, setSaved] = useState<GameNotes | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    readGameNotes(gameId, controller.signal).then(
      data => { if (!controller.signal.aborted) setSaved(data); },
      () => { if (!controller.signal.aborted) setFailed(true); },
    );
    return () => controller.abort();
  }, [gameId, attempt]);

  function refresh() {
    setSaved(null);
    setFailed(false);
    setAttempt(value => value + 1);
  }

  return (
    <DeckModal className="replay-notes" title="Game notes" busy={saving} onClose={onClose} returnFocus={button}>
      {saved ? (
        <GameNotesForm saved={saved} onSaved={setSaved} onClose={onClose} saving={saving} setSaving={setSaving} />
      ) : failed ? (
        <div role="alert">
          Couldn’t load your game notes. <button type="button" className="replay-btn" onClick={refresh}>Try again</button>
        </div>
      ) : <p role="status">Loading game notes…</p>}
    </DeckModal>
  );
}

function GameNotesForm({ saved, onSaved, onClose, saving, setSaving }: {
  saved: GameNotes;
  onSaved: (data: GameNotes) => void;
  onClose: () => void;
  saving: boolean;
  setSaving: (value: boolean) => void;
}) {
  const [draft, setDraft] = useState(saved);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const question = useId();
  const { reasons, options, side, nothing } = draft;
  const chips = offeredChips(options, { best_of: draft.bestOf, reasons });

  function toggle(label: string, on: boolean) {
    setDraft({ ...draft, reasons: toggledReasons(reasons, label, on, options), nothing: on ? false : nothing });
  }

  async function save() {
    setSaving(true);
    setError('');
    let partial = false;
    try {
      await saveGameNotes(saved, draft, data => {
        partial = true;
        onSaved(data);
      });
      onClose();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Try again.';
      setError((partial ? 'Some changes were saved. ' : 'Save failed. ') + message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="replay-notes-body" inert={saving}>
        {side && (
          <div className="replay-notes-reasons">
            <p id={question}>What decided this {side}?</p>
            <ReasonChips chips={chips} labelledBy={question} onToggle={toggle} small />
            <div className="review-actions">
              {!picking && (
                <button className="review-chip review-chip-small review-chip-add" type="button" onClick={() => setPicking(true)}>
                  <Plus aria-hidden="true" /> Your own reason
                </button>
              )}
              <button className={`review-chip review-chip-small review-chip-nothing${nothing ? ' review-chip-on' : ''}`}
                aria-pressed={nothing} type="button" onClick={() => setDraft({ ...draft, nothing: !nothing })}>
                {nothing && <Check aria-hidden="true" className="review-chip-check" />} Nothing to learn
              </button>
            </div>
            {picking && (
              <OwnReasonPicker options={options} picked={reasons} wins={side === 'win'}
                onPick={async choice => toggle(choice.label, true)} onClose={() => setPicking(false)} />
            )}
          </div>
        )}
        <label className="replay-notes-text">
          Your note
          <textarea rows={4} maxLength={NOTE_MAX} value={draft.note} placeholder="What stood out about this game?"
            onChange={event => setDraft({ ...draft, note: event.target.value })} />
        </label>
      </div>
      <div className="replay-notes-foot">
        {error && <span role="alert" className="review-error">{error}</span>}
        <button type="button" className="replay-btn" disabled={saving} onClick={onClose}>Cancel</button>
        <button type="button" className="replay-btn replay-notes-save" disabled={saving || picking} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </>
  );
}
