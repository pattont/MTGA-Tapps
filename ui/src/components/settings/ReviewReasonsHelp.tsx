import { useState } from 'react';
import { CircleHelp, Merge, Pencil, Trash2 } from 'lucide-react';
import { DeckModal } from '../DeckModal';

/**
 * The (?) beside the Review reasons card's collapse button: what a reason is,
 * what each control on a row does, and how to tidy the reasons the update made
 * from the old tags. Opens over the page; Esc or its close button puts the
 * focus back on the (?).
 */
export function ReviewReasonsHelpButton() {
  // The button that opened it, to put the focus back on when it closes.
  const [opener, setOpener] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <button
        aria-haspopup="dialog"
        aria-label="How review reasons work"
        className="section-collapse-button section-help-button"
        title="How review reasons work"
        type="button"
        onClick={(event) => setOpener(event.currentTarget)}
      >
        <CircleHelp aria-hidden="true" />
      </button>
      {opener ? (
        <DeckModal
          busy={false}
          className="reasons-help-modal"
          returnFocus={opener}
          title="How review reasons work"
          onClose={() => setOpener(null)}
        >
          <ReviewReasonsHelp />
        </DeckModal>
      ) : null}
    </>
  );
}

/** The dialog's words: facts in labelled rows, then the steps. */
export function ReviewReasonsHelp() {
  return (
    <div className="reasons-help">
      <p className="reasons-help-lede">
        A reason is your answer to <b>What decided it?</b> on a loss or a win. You pick reasons on a game's page and on
        the Review page, which then counts them under What repeats. This card is the list you pick from.
      </p>

      <h4>What each part does</h4>
      <dl className="reasons-help-rows">
        <div>
          <dt>Losses | Wins</dt>
          <dd>Losses and wins each have their own list. The switch picks the one you are editing.</dd>
        </div>
        <div>
          <dt>Built-in and Yours</dt>
          <dd>Built-in reasons come with the tracker. Yours are the ones you added. Both can be changed.</dd>
        </div>
        <div>
          <dt>Shown</dt>
          <dd>
            Off hides the reason on that side only. It stays on the games that have it and is still counted.
          </dd>
        </div>
        <div>
          <dt>
            <Pencil aria-hidden="true" /> Rename
          </dt>
          <dd>
            Changes the name on every game that has it. If that name is taken, the two merge once you confirm.
          </dd>
        </div>
        <div>
          <dt>
            <Merge aria-hidden="true" /> Merge
          </dt>
          <dd>
            Moves a reason's games onto another reason you pick from a list, and takes the first one off the list.
          </dd>
        </div>
        <div>
          <dt>
            <Trash2 aria-hidden="true" /> Delete
          </dt>
          <dd>Takes the reason off the list and off every game that has it. Undo is there for ten seconds.</dd>
        </div>
        <div>
          <dt>Add a reason</dt>
          <dd>Adds one in your own words (up to 30 characters) for the side shown.</dd>
        </div>
      </dl>

      <h4>If you used the old Tags line</h4>
      <p>
        The Tags line on a game's page is gone, and every tag you wrote is now a reason marked <b>From your tags</b>. A
        tag used on fewer than 3 games starts hidden. Nothing was lost: each one is still on its games.
      </p>
      <ol className="reasons-help-steps">
        <li>
          Pick the <b>From your tags</b> filter at the top right of the card.
        </li>
        <li>
          Merge the ones that mean the same thing. A reason that looks like another says <b>Similar to Flood</b>, with
          Merge beside it.
        </li>
        <li>
          Switch <b>Shown</b> on for the ones you want to pick again.
        </li>
        <li>Delete the ones you do not want, or leave them hidden. A hidden reason is out of the way.</li>
      </ol>

      <p className="reasons-help-foot">
        Changed a built-in reason and want it back? Restore defaults, at the foot of Settings, returns the built-in
        reasons and keeps yours.
      </p>
    </div>
  );
}
