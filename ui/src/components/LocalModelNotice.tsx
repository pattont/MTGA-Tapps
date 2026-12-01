/**
 * What to expect from a model on this computer (Ollama, LM Studio), shown
 * when one is picked as the Deck AI provider and from the form's "What to
 * expect from a local model" link. The Qt settings dialog has the same points
 * (`_LOCAL_MODEL_NOTICE` in settings_dialog.py): change both.
 *
 * Rendered into document.body: the Settings groups are size containers, which
 * makes them the containing block of a fixed overlay, so inside the card the
 * backdrop covered only the card and a tall dialog was cut off at the top.
 */

import { createPortal } from 'react-dom';
import { localServerName } from '../deckAiLocal';

export function LocalModelNotice({
  label,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  /** The provider's label, e.g. "Ollama (local)". */
  label: string;
  /** Shown when picking the provider; absent when only reading again. */
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const name = localServerName(label);
  return createPortal(
    <div
      className="modal-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        aria-labelledby="local-model-title"
        aria-modal="true"
        className="modal local-model-modal"
        role="dialog"
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel();
        }}
      >
        <h3 id="local-model-title">Using {name} on this computer</h3>
        <ul className="local-model-points">
          <li>
            <strong>It has to be running.</strong> {name} must be open, with a model downloaded, whenever you play. If
            it isn't, games are saved as usual and the opponent's deck keeps its colour name.
          </li>
          <li>
            <strong>Rougher labels.</strong> Small models know fewer Arena decks and newer cards than the hosted
            providers. A general chat model of about 7–14B parameters works best. A label that names a colour your
            opponent never showed is thrown away.
          </li>
          <li>
            <strong>Speed.</strong> It runs after each game, on the same computer as Arena. With Apple silicon or a
            graphics card an 8B model answers in a few seconds; without one it can take 30 seconds or more and keep the
            computer busy while your next game loads. The first game after the model starts is the slowest.
          </li>
          <li>
            <strong>Memory.</strong> An 8B model needs about 5–6 GB of free memory on top of Arena.
          </li>
          <li>
            <strong>Skip “thinking” models.</strong> They take many times longer to give one short answer.
          </li>
          <li className="local-model-plus">
            <strong>Private and free.</strong> Nothing leaves this computer, and there is no API bill.
          </li>
        </ul>
        <div className="modal-actions">
          {confirmLabel ? (
            <>
              <button className="modal-cancel" type="button" onClick={onCancel}>
                Cancel
              </button>
              {/* Picking the provider was deliberate: Enter goes ahead. */}
              <button autoFocus className="restore-defaults-button" type="button" onClick={onConfirm}>
                {confirmLabel}
              </button>
            </>
          ) : (
            <button autoFocus className="modal-cancel" type="button" onClick={onCancel}>
              Close
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
