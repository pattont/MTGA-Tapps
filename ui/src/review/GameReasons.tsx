import { useId, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { OwnReasonPicker, ReasonChips } from './ReasonChips';
import { addOwnReason, setGameReason, setNothingToLearn, type GameReviewAnswer, type ReasonOption } from './reviewApi';
import { fold, offeredChips, toggledReasons, type ReasonSuggestion } from './reviewModel';
import { reasonSettingsHash } from './reasonSettings';

/**
 * Game Detail's "What decided it?" for a loss or a win: the Review page's
 * reason chips of that side and Nothing to learn, saved on each click. The
 * page shows it only when the game payload carries `reason_options` (a
 * database the tracker has opened since the Review page came) and the game
 * is a loss or a win; the payload holds that side's options.
 */
export function GameReasons({
  gameId,
  bestOf,
  reasons: initialReasons,
  options: initialOptions,
  nothingToLearn: initialNothing,
  wins = false,
}: {
  gameId: string;
  bestOf: number | null;
  reasons: string[];
  options: ReasonOption[];
  nothingToLearn: boolean;
  /** A win: own reasons added here are offered on wins. */
  wins?: boolean;
}) {
  const id = useId().replace(/:/gu, '');
  const [reasons, setReasons] = useState(initialReasons);
  const [nothing, setNothing] = useState(initialNothing);
  const [options, setOptions] = useState(initialOptions);
  const [picking, setPicking] = useState(false);
  const [status, setStatus] = useState<{ kind: 'saved' | 'error'; text: string } | null>(null);
  const questionId = `game-reasons-q-${id}`;
  const chips = offeredChips(options, { best_of: bestOf, reasons });

  function settle(answer: GameReviewAnswer) {
    setReasons(answer.reasons);
    setNothing(answer.nothing_to_learn);
    setStatus({ kind: 'saved', text: 'Saved' });
  }

  async function run(next: { reasons: string[]; nothing: boolean }, request: () => Promise<GameReviewAnswer>, what: string) {
    const before = { reasons, nothing };
    setReasons(next.reasons);
    setNothing(next.nothing);
    setStatus(null);
    try {
      settle(await request());
    } catch (reason: unknown) {
      setReasons(before.reasons);
      setNothing(before.nothing);
      const message = reason instanceof Error && reason.message ? ` ${reason.message}` : '';
      setStatus({ kind: 'error', text: `${what}${message}` });
      throw reason;
    }
  }

  function toggle(label: string, on: boolean) {
    void run(
      { reasons: toggledReasons(reasons, label, on, options), nothing: on ? false : nothing },
      () => setGameReason(gameId, label, on),
      `${label} was not saved and was put back.`,
    ).catch(() => undefined);
  }

  async function pickOwn(choice: ReasonSuggestion) {
    let label = choice.label;
    let list = options;
    const known = options.find((option) => fold(option.label) === fold(choice.label));
    if (!known || known.hidden) {
      const answer = await addOwnReason(choice.label, wins ? 'win' : 'loss');
      label = answer.reason.label;
      // The answer's list has no suggestions: keep the ones this game had.
      const suggested = new Set(options.filter((option) => option.suggested).map((option) => option.label));
      list = answer.reasons.map((option) => ({ ...option, suggested: suggested.has(option.label) }));
      setOptions(list);
    } else {
      label = known.label;
    }
    await run(
      { reasons: toggledReasons(reasons, label, true, list), nothing: false },
      () => setGameReason(gameId, label, true),
      `${label} was not saved.`,
    );
  }

  return (
    <div className="game-reasons">
      <p className="game-reasons-question" id={questionId}>
        What decided it? <small>one click saves</small>
      </p>
      <ReasonChips chips={chips} labelledBy={questionId} onToggle={toggle} />
      {picking ? (
        <OwnReasonPicker options={options} picked={reasons} wins={wins} onClose={() => setPicking(false)} onPick={pickOwn} />
      ) : null}
      <div className="review-actions">
        {!picking ? (
          <button className="review-chip review-chip-add" type="button" onClick={() => setPicking(true)}>
            <Plus aria-hidden="true" />
            Your own reason
          </button>
        ) : null}
        <button
          aria-pressed={nothing}
          className={nothing ? 'review-chip review-chip-nothing review-chip-on' : 'review-chip review-chip-nothing'}
          type="button"
          onClick={() =>
            void run(
              { reasons, nothing: !nothing },
              () => setNothingToLearn(gameId, !nothing),
              'Nothing to learn was not saved.',
            ).catch(() => undefined)
          }
        >
          {nothing ? <Check aria-hidden="true" className="review-chip-check" /> : null}
          Nothing to learn
        </button>
        <span aria-live="polite" className={status?.kind === 'error' ? 'review-error' : 'review-saved-line'} role="status">
          {status?.text ?? ''}
        </span>
        {/* Rename, hide or delete any reason: one editor, in Settings. */}
        <a className="review-link game-reasons-edit" href={reasonSettingsHash(wins ? 'win' : 'loss')}>
          Edit reasons
        </a>
      </div>
    </div>
  );
}
