import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import type { GameDetail, GameShare } from '../api';
import { LifeRace } from '../ai/LifeRace';
import { CardPicture } from '../ai/ReviewParts';
import { CardLink } from '../components/CardLink';
import { ColorPips } from '../components/ColorPips';
import { DeckModal } from '../components/DeckModal';
import { ReplayLink } from '../components/ReplayLink';
import { TimelineList } from '../components/TimelineList';
import { BookmarkList } from '../components/BookmarkList';
import { useGameBookmarks } from '../useGameBookmarks';
import { replayState } from '../replayAvailability';
import { gameRouteHash, replayRouteHash } from '../routes';
import type { GameLoads } from './gameLoads';
import { arrowStepsRecap, gameRecap, type GameRecap as Recap } from './recapModel';
import { LossFacts, SharePill, type LossCardActions, type LossCardLinks } from './LossCard';
import { ReasonChips } from './ReasonChips';
import type { ReasonOption, ReviewLoss } from './reviewApi';
import { offeredChips, shortFormat, whenText } from './reviewModel';

type RecapLoad =
  | { status: 'loading'; gameId: string }
  | { status: 'error'; gameId: string; message: string }
  | { status: 'loaded'; gameId: string; detail: GameDetail; recap: Recap };

/** The recap's read of one game: the payload, then the extras (which never fail it). */
function useRecap(gameId: string, loads: GameLoads) {
  const [load, setLoad] = useState<RecapLoad>({ status: 'loading', gameId });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    Promise.all([loads.detail(gameId), loads.extras(gameId)])
      .then(([detail, share]) => {
        if (!cancelled) setLoad({ status: 'loaded', gameId, detail, recap: gameRecap(detail, share as GameShare | null) });
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setLoad({
            status: 'error',
            gameId,
            message: reason instanceof Error && reason.message ? reason.message : 'The game could not be read.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [gameId, loads, attempt]);
  const retry = useCallback(() => {
    setLoad({ status: 'loading', gameId });
    setAttempt((n) => n + 1);
  }, [gameId]);
  // A step to another game shows loading at once, not the last game's recap.
  return { load: load.gameId === gameId ? load : ({ status: 'loading', gameId } as RecapLoad), retry };
}

function RecapBody({
  loss,
  recap,
  detail,
  returnHash,
}: {
  loss: ReviewLoss;
  recap: Recap;
  detail: GameDetail;
  returnHash: string;
}) {
  // The game page's replay links, opened in a new tab so this page stays.
  const replayHref =
    replayState(loss.replay) === 'unavailable'
      ? undefined
      : (row: { id?: number | null }) =>
          typeof row.id === 'number' ? replayRouteHash(loss.game_id, { row: row.id, returnHash }) : null;
  // The page's own copy of the note: it is current after an edit on the card.
  const note = loss.note.trim();
  // The replay bookmarks, read when the game is shown; asked for only once the
  // tracker has the table (the row carries a count then).
  const marks = useGameBookmarks(loss.game_id, loss.bookmarks !== undefined);
  return (
    <>
      <section className="review-gd-section" aria-labelledby="review-gd-hand">
        <h4 id="review-gd-hand">Opening hand</h4>
        {recap.hand ? (
          <>
            <p className="review-gd-plain">{recap.hand.label}</p>
            <div className="review-gd-hand">
              {recap.hand.kept.map((name, index) => (
                // The site's hover preview, as on card names: the full card beside the pointer.
                <CardLink key={`${name}-${index}`} cardName={name} className="review-gd-hand-card" previewOnly>
                  <CardPicture
                    className="so-hand-card review-gd-card"
                    image={recap.images[name] ? { image_url: recap.images[name], art_url: null } : undefined}
                    name={name}
                  />
                </CardLink>
              ))}
            </div>
          </>
        ) : (
          <p className="review-gd-plain">The tracker did not see the opening hand of this game.</p>
        )}
      </section>

      {recap.life.length > 1 ? (
        <section className="review-gd-section" aria-labelledby="review-gd-life">
          <h4 id="review-gd-life">Life by turn</h4>
          <LifeRace height={118} points={recap.life} titled={false} />
        </section>
      ) : null}

      {marks.ready && marks.bookmarks.length ? (
        <section className="review-gd-section" aria-labelledby="review-gd-bookmarks">
          <h4 id="review-gd-bookmarks">Your bookmarks</h4>
          {/* The player's own notes, shown as the page shows their note. Open in replay opens a new tab. */}
          <BookmarkList
            bookmarks={marks.bookmarks}
            gameId={loss.game_id}
            newTab
            replayAvailable={replayState(loss.replay) !== 'unavailable'}
            returnHash={returnHash}
          />
        </section>
      ) : null}

      <section className="review-gd-section" aria-labelledby="review-gd-timeline">
        <h4 id="review-gd-timeline">Timeline</h4>
        {recap.timeline.length ? (
          // The game page's own Timeline: turn headers, each line with its time. Card
          // names preview on hover and the replay links open a new tab, so nothing
          // in it leaves the Review page.
          <div className="review-gd-timeline">
            <TimelineList cardPreviewOnly replayHref={replayHref} replayInNewTab rows={recap.timeline} timings={detail.turns} />
          </div>
        ) : (
          <p className="review-gd-plain">The tracker kept no log for this game.</p>
        )}
      </section>

      {recap.theirCards.length ? (
        <section className="review-gd-section" aria-labelledby="review-gd-theirs">
          <h4 id="review-gd-theirs">Their cards you saw</h4>
          <ul className="review-gd-theirs">
            {recap.theirCards.map((card) => (
              <li key={card.name}>
                <CardLink cardName={card.name} previewOnly />
                {card.plays > 1 ? <small>×{card.plays}</small> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {note ? (
        <section className="review-gd-section" aria-labelledby="review-gd-note">
          <h4 id="review-gd-note">Your note</h4>
          <p className="review-quote">{note}</p>
        </section>
      ) : null}
    </>
  );
}

/**
 * Game details: a recap of one loss (or win) over the Review page, to help
 * you remember it. The header steps between the games of the list behind it
 * ("Loss 2 of 63", Previous loss / Next loss, or the arrow keys); the reason
 * chips write as the card's do.
 */
export function GameRecap({
  gameId,
  loss,
  ready,
  options,
  loads,
  step,
  returnHash,
  returnFocus,
  actions,
  links,
  onStep,
  onClose,
  wins = false,
}: {
  gameId: string;
  /** The loss as the page holds it now (with any pick made since the last read). */
  loss: ReviewLoss;
  ready: boolean;
  options: readonly ReasonOption[];
  loads: GameLoads;
  step: { position: string; prev: string | null; next: string | null };
  returnHash: string;
  returnFocus: HTMLElement | null;
  actions: LossCardActions;
  links: LossCardLinks;
  onStep: (gameId: string) => void;
  onClose: () => void;
  /** A win: "Win over", "Won with". */
  wins?: boolean;
}) {
  const { load, retry } = useRecap(gameId, loads);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const questionId = `recap-q-${useId().replace(/:/gu, '')}`;
  const [error, setError] = useState<{ gameId: string; text: string } | null>(null);
  const chips = offeredChips(options, loss);
  const gameNumber = loss.best_of === 3 && loss.game_number ? ` · Game ${loss.game_number}` : '';

  // A new game starts at the top of the body.
  useEffect(() => {
    bodyRef.current?.scrollTo?.({ top: 0 });
  }, [gameId]);

  // Left and right arrows step, unless typing or another dialog (Share) is on top.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const dialog = bodyRef.current?.closest('dialog');
      const open = [...document.querySelectorAll('dialog[open]')];
      if (!dialog || open[open.length - 1] !== dialog) return;
      if (!arrowStepsRecap(event.target)) return;
      const target = event.key === 'ArrowLeft' ? step.prev : step.next;
      if (!target) return;
      event.preventDefault();
      onStep(target);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [step.prev, step.next, onStep]);

  function run(task: Promise<void>, what: string) {
    setError(null);
    task.catch((reason: unknown) =>
      setError({ gameId, text: `${what}${reason instanceof Error && reason.message ? ` ${reason.message}` : ''}` }),
    );
  }

  const shownError = error?.gameId === gameId ? error.text : null;
  const shareError = links.shareError(gameId);
  const noun = wins ? 'win' : 'loss';
  const Noun = wins ? 'Win' : 'Loss';
  const position = /^\d+ of \d+$/u.test(step.position) ? `${Noun} ${step.position}` : step.position;
  const stepper = (
    <div aria-label={`Step between ${wins ? 'wins' : 'losses'}`} className="review-gd-step" role="group">
      <button
        aria-keyshortcuts="ArrowLeft"
        aria-label={`Previous ${noun}`}
        className="review-button"
        disabled={!step.prev}
        type="button"
        onClick={() => step.prev && onStep(step.prev)}
      >
        <ChevronLeft aria-hidden="true" />
        <span className="review-gd-step-word">Previous {noun}</span>
      </button>
      <span aria-live="polite" className="review-gd-position">
        {position}
      </span>
      <button
        aria-keyshortcuts="ArrowRight"
        aria-label={`Next ${noun}`}
        className="review-button"
        disabled={!step.next}
        type="button"
        onClick={() => step.next && onStep(step.next)}
      >
        <span className="review-gd-step-word">Next {noun}</span>
        <ChevronRight aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <DeckModal
      busy={false}
      className="review-gd-modal"
      headerActions={stepper}
      returnFocus={returnFocus}
      title={`${wins ? 'Win over' : 'Loss to'} ${loss.opponent_deck ?? 'a deck not named'}`}
      onClose={onClose}
    >
      <div ref={bodyRef} className="review-gd-body">
        {/* The game's line under the title, the full width of the dialog (the header holds the stepper). */}
        <div className="review-gd-head">
          <p className="review-gd-sub">
            <ColorPips colors={loss.colors} size={15} />
            <span>
              {wins ? 'Won' : 'Lost'} with <b>{loss.deck}</b> · {shortFormat(loss.format_label)}
              {gameNumber} · <time dateTime={loss.started_at}>{whenText(loss.started_at)}</time>
            </span>
          </p>
          <LossFacts loss={loss} />
        </div>
        {load.status === 'loading' ? (
          <p className="review-gd-state" role="status">
            Reading the game…
          </p>
        ) : load.status === 'error' ? (
          <div className="review-gd-state review-gd-failed" role="alert">
            <p>
              <b>The game could not be read.</b> {load.message}
            </p>
            <button className="review-button" type="button" onClick={retry}>
              Try again
            </button>
          </div>
        ) : (
          <RecapBody detail={load.detail} loss={loss} recap={load.recap} returnHash={returnHash} />
        )}
      </div>

      <div className="review-gd-foot">
        {ready && loss.nothing_to_learn ? (
          <div className="review-gd-decided">
            <span className="review-saved-line">
              <Check aria-hidden="true" />
              Marked nothing to learn
            </span>
            <button
              className="review-link-button"
              type="button"
              onClick={() => run(actions.onNothing(loss, false), 'Nothing to learn was not taken off.')}
            >
              Take it back
            </button>
          </div>
        ) : null}
        {ready && !loss.nothing_to_learn ? (
          <div className="review-gd-decided">
            <p className="review-question" id={questionId}>
              What decided it?
            </p>
            <ReasonChips
              chips={chips}
              labelledBy={questionId}
              small
              onToggle={(label, on) => run(actions.onToggleReason(loss, label, on), `${label} was not saved and was put back.`)}
            />
            {loss.reasons.length === 0 ? (
              <button
                className="review-chip review-chip-small review-chip-nothing"
                type="button"
                onClick={() => run(actions.onNothing(loss, true), 'Nothing to learn was not saved.')}
              >
                Nothing to learn
              </button>
            ) : null}
          </div>
        ) : null}
        {shownError || shareError ? (
          <p className="review-error" role="alert">
            {shownError ?? shareError}
          </p>
        ) : null}
        <div className="review-gd-nav">
          <span className="review-gd-links">
            <a className="review-pill" href={gameRouteHash(gameId, returnHash)} rel="noreferrer" target="_blank">
              <ExternalLink aria-hidden="true" />
              Open game page
            </a>
            <SharePill busy={links.shareBusy(gameId)} onOpen={(opener) => links.onShare(loss, opener)} />
            <ReplayLink
              availability={loss.replay}
              className="review-pill-replay"
              gameId={gameId}
              newTab
              returnHash={returnHash}
              variant="button"
            />
          </span>
        </div>
      </div>
    </DeckModal>
  );
}
