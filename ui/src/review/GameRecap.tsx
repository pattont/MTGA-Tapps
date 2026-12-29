import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import type { GameDetail, GameShare } from '../api';
import { appendToNote } from '../ai/coachNote';
import { LifeChart } from '../components/LifeChart';
import { GameSummary } from '../components/GameSummary';
import { GameDrawBadge, GameInsights, GameMetrics } from '../components/GameInsights';
import { GameCombat } from '../components/GameCombat';
import { gameDraws } from '../gameDraws';
import { useGameMana } from '../useGameMana';
import { MetricCard } from '../components/MetricCard';
import { Section } from '../components/Section';
import { readCoachStart, type CoachStart } from '../ai/coachStart';
import { SecondOpinionSection, type CoachNote } from '../ai/SecondOpinionSection';
import { CardPicture } from '../ai/ReviewParts';
import { hasCommanders, opponentCommander, opponentName } from '../commanderNames';
import { CardLink } from '../components/CardLink';
import { ColorPips } from '../components/ColorPips';
import { DeckModal } from '../components/DeckModal';
import { MulliganHistory, OpeningHandCards } from '../components/OpeningHandCards';
import { ReplayLink } from '../components/ReplayLink';
import { TimelineList } from '../components/TimelineList';
import { BookmarkList } from '../components/BookmarkList';
import { useGameBookmarks } from '../useGameBookmarks';
import { replayState } from '../replayAvailability';
import { gameRouteHash, replayRouteHash } from '../routes';
import { siblingLoss } from './siblingLoss';
import { NOTE_MAX } from '../ai/coachNote';
import { CommanderMatchup } from './CommanderMatchup';
import type { GameLoads } from './gameLoads';
import { arrowStepsRecap, gameRecap, type GameRecap as Recap, type TheirCard, type TheirCards } from './recapModel';
import { LandBarMeter, LossFacts, ReviewFlags, SharePill, type LossCardActions, type LossCardLinks } from './LossCard';
import { ReasonChips } from './ReasonChips';
import type { ReasonOption, ReviewLoss } from './reviewApi';
import { endingText, landBar, toggledReasons, offeredChips, shortFormat, whenText } from './reviewModel';

type RecapLoad =
  | { status: 'loading'; gameId: string }
  | { status: 'error'; gameId: string; message: string }
  | { status: 'loaded'; gameId: string; detail: GameDetail; recap: Recap; coach: CoachStart | null };

/** The recap's read of one game: the payload, then the extras (which never fail it). */
function useRecap(gameId: string, loads: GameLoads, bo3: boolean) {
  const [load, setLoad] = useState<RecapLoad>({ status: 'loading', gameId });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    // The AI Coach's reads come with the game, so the recap is whole on its first paint; they never fail it.
    Promise.all([loads.detail(gameId), loads.extras(gameId), readCoachStart(gameId, bo3)])
      .then(([detail, share, coach]) => {
        if (!cancelled) {
          setLoad({ status: 'loaded', gameId, detail, recap: gameRecap(detail, share as GameShare | null), coach });
        }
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
  }, [gameId, loads, attempt, bo3]);
  const retry = useCallback(() => {
    setLoad({ status: 'loading', gameId });
    setAttempt((n) => n + 1);
  }, [gameId]);
  // A step to another game shows loading at once, not the last game's recap.
  return { load: load.gameId === gameId ? load : ({ status: 'loading', gameId } as RecapLoad), retry };
}

/** Their cards as pictures, each a hover preview, with its line under it. */
function TheirCardGrid({
  cards,
  images,
  label,
}: {
  cards: TheirCard[];
  images: Record<string, string>;
  label: string;
}) {
  return (
    <ul aria-label={label} className="review-gd-theirs">
      {cards.map((card) => (
        <li key={card.name}>
          <CardLink cardName={card.name} className="review-gd-hand-card" previewOnly>
            <CardPicture
              className="so-hand-card review-gd-card"
              image={images[card.name] ? { image_url: images[card.name], art_url: null } : undefined}
              name={card.name}
            />
          </CardLink>
          <span className="review-gd-caption">{card.caption}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * What the opponent showed, near the top so a reason can be read off it: the
 * cards they cast in the order they came, their lands on one line, and the
 * cards revealed without being cast (discarded, milled, exiled, seen drawn).
 */
function TheirCardsSection({ cards, images }: { cards: TheirCards; images: Record<string, string> }) {
  const { played, lands, revealed } = cards;
  const none = !played.length && !lands.length && !revealed.length;
  return (
    <section className="review-gd-section" aria-labelledby="review-gd-theirs">
      <h4 id="review-gd-theirs">Their cards</h4>
      {none ? <p className="review-gd-plain">The tracker saw none of their cards in this game.</p> : null}
      {played.length ? (
        <div className="review-gd-theirs-part">
          <h5>
            Cast <span>{played.length}, in the order they came</span>
          </h5>
          <TheirCardGrid cards={played} images={images} label="Cards they cast" />
        </div>
      ) : null}
      {lands.length ? (
        <p className="review-gd-lands">
          <span className="review-gd-lands-label">Lands</span>
          {lands.map((land, index) => (
            <span key={land.name}>
              <CardLink cardName={land.name} previewOnly />
              {land.count > 1 ? <small> ×{land.count}</small> : null}
              {index < lands.length - 1 ? ', ' : null}
            </span>
          ))}
        </p>
      ) : null}
      {revealed.length ? (
        <div className="review-gd-theirs-part">
          <h5>
            Revealed, not cast <span>{revealed.length}</span>
          </h5>
          <TheirCardGrid cards={revealed} images={images} label="Their cards revealed without being cast" />
        </div>
      ) : null}
    </section>
  );
}

function RecapBody({
  loss,
  wins,
  origin,
  select,
  recap,
  detail,
  coach,
  returnHash,
  onSaveNote,
  draft,
  setDraft,
  onAnswerSaved,
}: {
  loss: ReviewLoss;
  wins: boolean;
  origin: string;
  select: (id: string) => void;
  recap: Recap;
  detail: GameDetail;
  coach: CoachStart | null;
  returnHash: string;
  draft: string | null;
  setDraft: (draft: string | null) => void;
  onSaveNote: (note: string) => Promise<void>;
  onAnswerSaved: () => void;
}) {
  // The game page's replay links, opened in a new tab so this page stays.
  const replayHref =
    replayState(loss.replay) === 'unavailable'
      ? undefined
      : (row: { id?: number | null }) =>
          typeof row.id === 'number' ? replayRouteHash(loss.game_id, { row: row.id, returnHash }) : null;
  // The page's own copy of the note: it is current after an edit on the card.
  const note = loss.note.trim();

  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  // The replay bookmarks, read when the game is shown; asked for only once the
  // tracker has the table (the row carries a count then).
  const marks = useGameBookmarks(loss.game_id, loss.bookmarks !== undefined);
  // The AI Coach's "Show in timeline": the Timeline below scrolls to the turn.
  const [shownTurn, setShownTurn] = useState<{ turn: number; token: number } | null>(null);
  const showTurn = useCallback((turn: number) => setShownTurn((last) => ({ turn, token: (last?.token ?? 0) + 1 })), []);
  // What the AI Coach reads of the game on this page: the log with both players' names taken out.
  const coachDetail = useMemo(() => ({ ...detail, timeline: recap.timeline }), [detail, recap.timeline]);
  // The card's note is the AI Coach's note here: saved already, and a takeaway is added through the page's own write.
  const [noteVersion, setNoteVersion] = useState(0);
  async function storeDraft() {
    if (draft === null) return true;
    setSaving(true);
    setFailed(false);
    try {
      await onSaveNote(draft);
      setDraft(null);
      setNoteVersion((v) => v + 1);
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setSaving(false);
    }
  }
  const coachNote: CoachNote = {
    note: draft ?? loss.note,
    version: noteVersion,
    save: storeDraft,
    append: async (text) => {
      const result = appendToNote(draft ?? loss.note, text);
      if (result.kind === 'already' || result.kind === 'empty') return 'already';
      if (result.kind === 'too-long') return 'too-long';
      try {
        await onSaveNote(result.note);
        setDraft(null);
        setNoteVersion((version) => version + 1);
        return 'added';
      } catch {
        return 'error';
      }
    },
  };
  const mulliganHands = detail.mulligan_hands ?? [];
  const draws = gameDraws(detail);
  const hasCombat = detail.participant_stats.length > 0;
  const mana = useGameMana(hasCombat ? detail : null, true);
  const lands = landBar({
    lands_seen: draws.landsSeen,
    total_cards_seen: draws.totalCardsSeen,
    expected_lands_seen: draws.expectedLandsSeen,
  });
  // Shown with a saved answer, or when one can be asked for; never just to say no provider is set up.
  const coachShown =
    coach !== null &&
    (coach.status.provider_ready ||
      coach.reviews.reviews.length > 0 ||
      (detail.game.best_of === 3 && coach.status.features.match));
  return (
    <>
      <div className="review-gd-head">
        <GameSummary
          detail={detail}
          backHref={returnHash}
          review={{
            origin,
            select,
            deck: loss.deck,
            opponentDeck: opponentName(loss) ?? 'Deck not named',
            colors: loss.colors,
            ending: endingText(loss, wins),
          }}
          status={<><GameDrawBadge draws={draws} /><ReviewFlags loss={loss} /></>}
        />
        <CommanderMatchup
          colors={loss.colors}
          opponentDeck={opponentCommander(loss) ? loss.opponent_deck : null}
          returnHash={returnHash}
          row={loss}
        />
        <GameMetrics detail={detail}>
          <MetricCard
            label="Lands Seen"
            value={lands ? (
              <span className="review-gd-lands-seen">
                {lands.seen} of {lands.total}
                <LandBarMeter lands={lands} />
                <small>{lands.expected.toFixed(1)} expected</small>
              </span>
            ) : '—'}
          />
        </GameMetrics>
      </div>
      {coach && coachShown ? (
        <div className="review-gd-coach">
          <SecondOpinionSection
            key={loss.game_id}
            detail={coachDetail}
            note={coachNote}
            replayInNewTab
            returnHash={returnHash}
            start={coach}
            onAnswerSaved={onAnswerSaved}
            onShowTurn={showTurn}
          />
        </div>
      ) : null}

      <section className="review-gd-section review-gd-opening" aria-labelledby="review-gd-hand">
        <h4 id="review-gd-hand">Opening hand</h4>
        {mulliganHands.length ? (
          <MulliganHistory hands={mulliganHands} previewOnly />
        ) : recap.hand && (detail.player.mulligans ?? 0) > 0 ? (
          <p className="review-gd-plain">{recap.hand.label}</p>
        ) : null}
        {recap.hand ? (
          <OpeningHandCards
            cards={recap.hand.kept}
            images={{ ...recap.images, ...detail.opening_hand_images }}
            label={mulliganHands.length ? 'Kept hand' : 'Opening hand'}
            previewOnly
          />
        ) : (
          <p className="review-gd-plain">The tracker did not see the opening hand of this game.</p>
        )}
      </section>

      <TheirCardsSection cards={recap.theirCards} images={recap.images} />

      <GameInsights detail={detail} draws={draws} />
      {hasCombat && <GameCombat detail={detail} mana={mana} defaultCollapsed />}
      {recap.life.length > 1 && (
        <Section id="game-life" title="Life Totals">
          <LifeChart
            points={recap.life}
            replayForTurn={(turn) => replayHref && (
              <ReplayLink
                gameId={loss.game_id}
                turn={turn}
                variant="button"
                availability={loss.replay}
                returnHash={returnHash}
                newTab
              />
            )}
          />
        </Section>
      )}

      {marks.ready && (marks.bookmarks.length > 0 || marks.removed || marks.error) ? (
        <section className="review-gd-section" aria-labelledby="review-gd-bookmarks">
          <h4 id="review-gd-bookmarks">Your bookmarks</h4>
          {/* The player's own notes, shown as the page shows their note. Open in replay opens a new tab. */}
          <BookmarkList
            bookmarks={marks.bookmarks}
            gameId={loss.game_id}
            newTab
            replayAvailable={replayState(loss.replay) !== 'unavailable'}
            returnHash={returnHash}
            onReview={(bookmark) => void marks.review(bookmark)}
            onRemove={(bookmark) => void marks.remove(bookmark).catch(() => undefined)}
          />
          {marks.removed ? (
            <p role="status">
              Bookmark removed.{' '}
              <button className="bookmark-undo" type="button" onClick={() => void marks.undo()}>
                Undo
              </button>
            </p>
          ) : null}
          {marks.error ? <p role="alert">{marks.error}</p> : null}
        </section>
      ) : null}

      <section className="review-gd-section" aria-labelledby="review-gd-timeline">
        <h4 id="review-gd-timeline">Timeline</h4>
        {recap.timeline.length ? (
          // The game page's own Timeline: turn headers, each line with its time. Card
          // names preview on hover and the replay links open a new tab, so nothing
          // in it leaves the Review page.
          <div className="review-gd-timeline">
            <TimelineList
              cardPreviewOnly
              highlightTurn={shownTurn}
              replayHref={replayHref}
              replayInNewTab
              rows={recap.timeline}
              details={recap.details}
              capture={detail.game.capture}
              timings={detail.turns}
            />
          </div>
        ) : (
          <p className="review-gd-plain">The tracker kept no log for this game.</p>
        )}
      </section>

      {loss.best_of === 3 ? (
        <section className="review-gd-section">
          <h4>Your Game {loss.game_number} note</h4>
          <textarea
            className="annotation-note"
            aria-label="Game note"
            rows={2}
            maxLength={NOTE_MAX}
            value={draft ?? note}
            disabled={saving}
            onChange={(e) => setDraft(e.currentTarget.value)}
          />
          {draft !== null && (
            <button type="button" className="review-button" disabled={saving} onClick={() => void storeDraft()}>
              Save note
            </button>
          )}
          {failed && <span role="alert">Note could not be saved.</span>}
        </section>
      ) : note ? (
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
  gameId: origin,
  loss: original,
  ready,
  options: originalOptions,
  loads,
  step,
  returnHash,
  returnFocus,
  actions,
  links,
  onStep,
  onClose,
  onAnswerSaved,
  wins: queueWins = false,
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
  /** The AI Coach saved an answer for a game here: the page reads its list again. */
  onAnswerSaved: () => void;
  /** A win: "Win over", "Won with". */
  wins?: boolean;
}) {
  const [selection, setSelection] = useState({ origin, id: origin });
  if (selection.origin !== origin) setSelection({ origin, id: origin });
  const gameId = selection.origin === origin ? selection.id : origin;
  const { load, retry } = useRecap(gameId, loads, original.best_of === 3);
  const [drafts, setDrafts] = useState<Record<string, string | null>>({});
  const other = gameId !== origin;
  const detail = load.status === 'loaded' ? load.detail : null;
  const [updates, setUpdates] = useState<Record<string, Partial<GameDetail>>>({});
  const sibling = other && detail ? { ...detail, ...updates[gameId] } : null;
  const loss = sibling ? siblingLoss(sibling) : original;
  const wins = sibling ? sibling.game.outcome === 'win' : queueWins;
  const options = sibling ? (sibling.reason_options ?? []) : originalOptions;
  const [saving, setSaving] = useState(false);
  async function persist(task: Promise<void>, patch: Partial<GameDetail>) {
    setSaving(true);
    try {
      await task;
      loads.update?.(gameId, patch);
      setUpdates((all) => ({ ...all, [gameId]: { ...all[gameId], ...patch } }));
    } finally {
      setSaving(false);
    }
  }
  const saveNote = (note: string) =>
    persist(actions.onSaveNote(loss, note), {
      annotation: { game_id: gameId, tags: [], ...detail?.annotation, note: note.trim() },
    });
  const toggle = (label: string, on: boolean) =>
    persist(actions.onToggleReason(loss, label, on), {
      reasons: toggledReasons(loss.reasons, label, on, options),
      ...(on ? { nothing_to_learn: false } : {}),
    });
  const nothing = (value: boolean) => persist(actions.onNothing(loss, value), { nothing_to_learn: value });
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const questionId = `recap-q-${useId().replace(/:/gu, '')}`;
  const [error, setError] = useState<{ gameId: string; text: string } | null>(null);
  const chips = offeredChips(options, loss);
  const gameNumber = loss.best_of === 3 && loss.game_number ? ` · Game ${loss.game_number}` : '';

  // A new game starts at the top of the body.
  useEffect(() => {
    bodyRef.current?.scrollTo?.({ top: 0 });
    bodyRef.current?.closest('dialog')?.scrollTo?.({ top: 0 });
  }, [gameId]);

  // Left and right arrows step, unless typing or another dialog (Share) is on top.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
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
  const commanderGame = hasCommanders(loss);
  const noun = queueWins ? 'win' : 'loss';
  const Noun = queueWins ? 'Win' : 'Loss';
  const position = /^\d+ of \d+$/u.test(step.position) ? `${Noun} ${step.position}` : step.position;
  const stepper = (
    <div aria-label={`Step between ${queueWins ? 'wins' : 'losses'}`} className="review-gd-step" role="group">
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
      className={`review-gd-modal ${wins ? 'review-gd-win' : 'review-gd-loss'}`}
      headerActions={stepper}
      returnFocus={returnFocus}
      title={
        <>
          <span className="review-gd-result">{wins ? 'Win' : 'Loss'}</span>{' '}
          {wins ? 'over' : 'to'} {opponentName(loss) ?? 'a deck not named'}
        </>
      }
      onClose={onClose}
    >
      <div ref={bodyRef} className="review-gd-body">
        {!detail && !other && (
          <div className="review-gd-head">
            <p className="review-gd-sub">
              {commanderGame ? null : <ColorPips colors={loss.colors} size={15} />}
              <span>
                {wins ? 'Won' : 'Lost'} with <b>{loss.deck}</b> · {shortFormat(loss.format_label)}
                {gameNumber} · <time dateTime={loss.started_at}>{whenText(loss.started_at)}</time>
              </span>
            </p>
            <CommanderMatchup
              colors={loss.colors}
              opponentDeck={opponentCommander(loss) ? loss.opponent_deck : null}
              returnHash={returnHash}
              row={loss}
            />
            <LossFacts loss={loss} wins={wins} />
          </div>
        )}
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
            {other && (
              <button className="review-link-button" type="button" onClick={() => setSelection({ origin, id: origin })}>
                Back to review
              </button>
            )}
          </div>
        ) : (
          <RecapBody
            key={gameId}
            wins={wins}
            origin={origin}
            select={(id) => setSelection({ origin, id })}
            coach={load.coach}
            detail={load.detail}
            loss={loss}
            recap={load.recap}
            returnHash={returnHash}
            onAnswerSaved={onAnswerSaved}
            draft={drafts[gameId] ?? null}
            setDraft={(value) => setDrafts((all) => ({ ...all, [gameId]: value }))}
            onSaveNote={saveNote}
          />
        )}
      </div>

      {(!other || sibling) && (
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
                onClick={() => run(nothing(false), 'Nothing to learn was not taken off.')}
              >
                Take it back
              </button>
            </div>
          ) : null}
          {ready && !loss.nothing_to_learn ? (
            <div className="review-gd-decided">
              <p className="review-question" id={questionId}>
                {loss.best_of === 3 ? `Game ${loss.game_number} · ${wins ? 'Win' : 'Loss'} · ` : ''}What decided it?
              </p>
              <ReasonChips
                chips={chips}
                disabled={saving}
                labelledBy={questionId}
                small
                onToggle={(label, on) => run(toggle(label, on), `${label} was not saved and was put back.`)}
              />
              {loss.reasons.length === 0 ? (
                <button
                  className="review-chip review-chip-small review-chip-nothing"
                  type="button"
                  onClick={() => run(nothing(true), 'Nothing to learn was not saved.')}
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
      )}
    </DeckModal>
  );
}
