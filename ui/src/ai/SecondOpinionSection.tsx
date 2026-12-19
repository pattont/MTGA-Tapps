import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { AiGameReviews, AiReviewEstimate, AiReviewJob, AiReviewStatus, AiSavedReview, GameDetail } from '../api';
import { DeckModal } from '../components/DeckModal';
import { formatDateTime } from '../format';
import { replayState } from '../replayAvailability';
import {
  ReviewRequestError,
  cancelReviewJob,
  estimateGameReview,
  fetchGameReviews,
  fetchReviewStatus,
  previewGameReview,
  startGameReview,
} from './aiApi';
import type { CoachStart } from './coachStart';
import { CostLine, CutNotice } from './CostLine';
import { JobProgress } from './JobProgress';
import { CoachTakeaways } from './CoachTakeaways';
import { QUESTION_MAX, questionFromNote, readFullAnswer, writeFullAnswer } from './coachNote';
import { KeyMoments, QuestionAnswer, Verdict, type ReviewHands } from './KeyMoments';
import { ProviderMissing, SETTINGS_AI_HASH } from './ProviderMissing';
import { LIMITS_TEXT, actualCostText, answeredBy, formatClock, readView, writeView, type ReviewView } from './secondOpinion';
import type { GameNote } from '../useGameNote';
import { useAiJob } from './useAiJob';
import { PlainReview, WrittenReview } from './WrittenReview';

export const ESTIMATE_DEBOUNCE_MS = 500;

interface Failure {
  message: string;
  hint: string | null;
  code: string | null;
}

function failureOf(error: unknown): Failure {
  if (error instanceof ReviewRequestError) return { message: error.message, hint: error.hint, code: error.code };
  return { message: error instanceof Error ? error.message : 'The request could not start', hint: null, code: null };
}

function handsOf(detail: GameDetail): ReviewHands {
  const hands = detail.mulligan_hands ?? [];
  const mulligans = detail.player.mulligans ?? 0;
  const last = hands[hands.length - 1];
  return {
    sentBack: mulligans > 0 ? hands.slice(0, -1) : [],
    kept: detail.opening_hand,
    bottomed: (last?.cards ?? []).filter((card) => card.bottomed).map((card) => card.display_name),
  };
}

/** What the AI Coach needs of the page's note: its text, its saves, and a way to add a line. */
export type CoachNote = Pick<GameNote, 'note' | 'version' | 'save' | 'append'>;

/**
 * Game Detail's AI Coach, the first part of "AI Coach & Notes": an AI
 * opinion on this game, asked for with a click, with its size and cost shown
 * first. The note under it is the only text box: asking saves the note, then
 * sends it as the question when it fits the question cap (`questionFromNote`).
 * A saved answer shows the short version, the answer to what was written and
 * the takeaways; the rest folds behind "Show the full answer". Not rendered at
 * all while Settings → AI or Game review is off.
 */
export function SecondOpinionSection({
  detail,
  note,
  returnHash,
  onShowTurn,
  onAvailable,
  start: given,
  lede,
  replayInNewTab = false,
  onAnswerSaved,
}: {
  detail: GameDetail;
  /** The page's note: read for the question, saved before asking, added to by a takeaway. */
  note: CoachNote;
  /** This game page: the replay's way back. */
  returnHash: string;
  /** Scroll the Timeline to a turn and highlight it. */
  onShowTurn: (turn: number) => void;
  /** Told whether the part is drawn at all (Game review on), so the host can name its section. */
  onAvailable?: (shown: boolean) => void;
  /** The status and saved answers the host read with the game, so the part is whole on its first paint. */
  start?: CoachStart;
  /** The sentence shown before a first answer, where the note is not "below" (Game details). */
  lede?: string;
  /** Replay links open a new tab, so the page the part sits on stays. */
  replayInNewTab?: boolean;
  /** A new answer was saved: the host's own list can read again. */
  onAnswerSaved?: () => void;
}) {
  const gameId = detail.game.game_id;
  const fullId = `coach-full-${useId().replace(/:/gu, '')}`;
  // undefined while loading; null from a tracker without the AI Coach.
  const [status, setStatus] = useState<AiReviewStatus | null | undefined>(given?.status);
  const [reviews, setReviews] = useState<AiGameReviews | null>(given?.reviews ?? null);
  const [reviewsToken, setReviewsToken] = useState(0);
  const [jobId, setJobId] = useState<string | null>(() =>
    given?.status.job && given.status.job.game_id === gameId ? given.status.job.id : null,
  );
  // The host's reads stand in for this part's own first ones.
  const started = useRef(Boolean(given));
  const [startedJob, setStartedJob] = useState<AiReviewJob | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<AiReviewEstimate | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [view, setViewState] = useState<ReviewView>(readView);
  const [fullOpen, setFullOpen] = useState<boolean>(readFullAnswer);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  // "What is sent": the exact text, and the control to give focus back to.
  const [sent, setSent] = useState<{
    opener: HTMLElement | null;
    body: { text: string } | { error: string } | 'loading';
  } | null>(null);
  // The note's words as the question a click would send: the estimate and the
  // preview use the same rule, so the size and cost shown are the ones charged.
  const question = questionFromNote(note.note);
  const noteRef = useRef(note);
  const savedRef = useRef(onAnswerSaved);
  useEffect(() => {
    noteRef.current = note;
    savedRef.current = onAnswerSaved;
  });

  useEffect(() => {
    if (started.current) return undefined;
    let cancelled = false;
    fetchReviewStatus()
      .then((next) => {
        if (cancelled) return;
        setStatus(next);
        if (next?.job && next.job.game_id === gameId) setJobId(next.job.id);
      })
      .catch(() => {
        if (!cancelled) setStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  const enabled = status?.features?.game === true;
  const providerReady = Boolean(status?.provider_ready);

  useEffect(() => {
    if (!enabled || (started.current && reviewsToken === 0)) return undefined;
    const controller = new AbortController();
    fetchGameReviews(gameId, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setReviews(next);
      })
      .catch(() => {
        if (!controller.signal.aborted) setReviews({ ready: false, reviews: [] });
      });
    return () => controller.abort();
  }, [enabled, gameId, reviewsToken]);

  // The size and cost of what a click would send: on arrival, as the note's
  // question changes, and after each save (the saved note is part of what is sent).
  const firstEstimate = useRef(true);
  useEffect(() => {
    if (!enabled || !providerReady || jobId) return undefined;
    const controller = new AbortController();
    const wait = firstEstimate.current ? 0 : ESTIMATE_DEBOUNCE_MS;
    firstEstimate.current = false;
    const timer = window.setTimeout(() => {
      estimateGameReview(gameId, question, controller.signal)
        .then((next) => {
          if (controller.signal.aborted) return;
          setEstimate(next);
          setEstimateError(null);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setEstimate(null);
          setEstimateError(failureOf(error).message);
        });
    }, wait);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [enabled, providerReady, jobId, gameId, question, note.version]);

  const polled = useAiJob(jobId, (finished) => {
    setJobId(null);
    setStartedJob(null);
    setCancelling(false);
    if (!finished) return;
    if (finished.state === 'done') {
      setSelectedId(null);
      setFailure(null);
      setReviewsToken((token) => token + 1);
      savedRef.current?.();
    } else if (finished.state === 'cancelled') {
      setNotice('Cancelled. Nothing was saved.');
    } else {
      setFailure({ message: finished.error ?? 'The request failed', hint: finished.error_hint, code: finished.error_code });
    }
  });
  const job = jobId ? (polled ?? startedJob) : null;

  const saved = useMemo(() => reviews?.reviews ?? [], [reviews]);
  const shown: AiSavedReview | undefined = useMemo(
    () => saved.find((review) => review.id === selectedId) ?? saved[0],
    [saved, selectedId],
  );
  const earlier = saved.filter((review) => review.id !== shown?.id);
  const images = reviews?.images ?? {};
  const hands = useMemo(() => handsOf(detail), [detail]);

  useEffect(() => {
    onAvailable?.(enabled);
  }, [enabled, onAvailable]);

  if (!enabled) return null;

  async function start() {
    setStarting(true);
    setFailure(null);
    setNotice(null);
    try {
      // The note first, so the model reads it as it stands; then its words as the question.
      const asked = questionFromNote(noteRef.current.note);
      await noteRef.current.save();
      const next = await startGameReview(gameId, asked);
      setStartedJob(next);
      setJobId(next.id);
    } catch (error: unknown) {
      setFailure(failureOf(error));
    } finally {
      setStarting(false);
    }
  }

  async function cancel() {
    if (!jobId) return;
    setCancelling(true);
    try {
      await cancelReviewJob(jobId);
    } catch {
      setCancelling(false);
    }
  }

  function setView(next: ReviewView) {
    setViewState(next);
    writeView(next);
  }

  function toggleFull() {
    setFullOpen((open) => {
      writeFullAnswer(!open);
      return !open;
    });
  }

  async function showSent(opener: HTMLElement | null) {
    setSent({ opener, body: 'loading' });
    try {
      const asked = questionFromNote(noteRef.current.note);
      await noteRef.current.save();
      const text = await previewGameReview(gameId, asked);
      setSent((current) => (current ? { ...current, body: { text } } : current));
    } catch (error: unknown) {
      const message = failureOf(error).message;
      setSent((current) => (current ? { ...current, body: { error: message } } : current));
    }
  }

  const structured = shown?.status === 'structured' && shown.reply ? shown.reply : null;
  const running = Boolean(job);
  const cost = shown ? actualCostText(shown) : null;
  const by = shown ? answeredBy(shown) : null;
  // The eyebrow says AI Coach, so no separate AI tag beside it.
  const meta =
    running && job ? (
      <span className="so-clock" aria-label="Waiting for">
        {formatClock(job.elapsed)}
      </span>
    ) : shown ? (
      <span className="coach-part-meta">
        {shown.status === 'plain' ? <span className="so-plain-tag">Plain text</span> : null}
        <span className="so-saved">
          <span>
            {shown === saved[0] ? 'Saved with this game' : 'An earlier answer'} · {formatDateTime(shown.created_at)}
            {by ? ` · ${by}` : ''}
            {cost ? ` · ${cost}` : ''}
          </span>
        </span>
      </span>
    ) : null;

  const failureBox = failure ? (
    <div className="so-error" role="alert">
      <b>{failure.message}.</b> {failure.hint ?? ''}
      {failure.code === 'no_provider' ? (
        <>
          {' '}
          <a href={SETTINGS_AI_HASH}>Settings → AI</a>
        </>
      ) : null}
    </div>
  ) : null;

  const blocked = estimate !== null && (!estimate.fits || Boolean(estimate.spending_pause));
  const longNote = note.note.trim().length > QUESTION_MAX;
  const askRow = providerReady ? (
    <div className="coach-ask">
      {estimate ? <CutNotice estimate={estimate} /> : null}
      <div className="coach-ask-row">
        <button className="so-button so-button-ai" disabled={starting || blocked} type="button" onClick={() => void start()}>
          {starting ? 'Starting…' : failure ? 'Try again' : saved.length ? 'Ask again' : '✦ Ask the AI Coach'}
        </button>
        <CostLine error={estimateError} estimate={estimate} onShowSent={() => void showSent(document.activeElement as HTMLElement | null)} />
      </div>
      {longNote ? (
        <p className="so-fine">
          Your note is over {QUESTION_MAX} characters, so it goes as your note, without a question.
        </p>
      ) : null}
      {saved.length ? (
        <p className="so-fine">
          A new answer replaces this one; {saved.length === 1 ? 'this one stays' : 'earlier ones stay'} under Earlier
          answers in the full answer.
        </p>
      ) : null}
      {notice ? (
        <p className="so-fine" role="status">
          {notice}
        </p>
      ) : null}
    </div>
  ) : (
    <ProviderMissing again={saved.length > 0} missing={status?.provider_missing ?? null} />
  );

  let body;
  if (running && job) {
    body = <JobProgress cancelling={cancelling} job={job} onCancel={() => void cancel()} />;
  } else if (shown) {
    body = (
      <>
        {failureBox}
        {structured ? (
          <Verdict images={images} model={shown.model} providerLabel={shown.provider_label} reply={structured} />
        ) : null}
        {shown.question ? (
          <QuestionAnswer hands={hands} images={images} question={shown.question} reply={structured} onShowTurn={onShowTurn} />
        ) : null}
        {structured ? null : <PlainReview text={shown.text} onShowTurn={onShowTurn} />}
        {structured && structured.takeaways.length ? (
          <CoachTakeaways items={structured.takeaways} note={note.note} onAdd={note.append} onShowTurn={onShowTurn} />
        ) : null}
        <div className="coach-fold">
          <button aria-controls={fullId} aria-expanded={fullOpen} className="coach-fold-button" type="button" onClick={toggleFull}>
            {fullOpen ? 'Hide the full answer' : 'Show the full answer'}
            <ChevronDown aria-hidden="true" className="coach-fold-chevron" />
          </button>
        </div>
        {fullOpen ? (
          <div className="coach-full" id={fullId}>
            {structured ? (
              <div className="coach-full-block">
                <div className="coach-full-head">
                  <h5 className="coach-subhead">{view === 'moments' ? 'Key moments' : 'Written'}</h5>
                  <div aria-label="View" className="so-seg" role="group">
                    <button aria-pressed={view === 'moments'} type="button" onClick={() => setView('moments')}>
                      Key moments
                    </button>
                    <button aria-pressed={view === 'written'} type="button" onClick={() => setView('written')}>
                      Written
                    </button>
                  </div>
                </div>
                {view === 'moments' ? (
                  <KeyMoments
                    gameId={gameId}
                    images={images}
                    replayAvailable={replayState(detail.game.replay) !== 'unavailable'}
                    replayInNewTab={replayInNewTab}
                    reply={structured}
                    returnHash={returnHash}
                    timeline={detail.timeline}
                    onShowTurn={onShowTurn}
                  />
                ) : (
                  // The answer and the takeaways are shown above: the moments as prose here.
                  <WrittenReview question={null} reply={{ ...structured, takeaways: [] }} onShowTurn={onShowTurn} />
                )}
              </div>
            ) : null}
            <div className="so-card so-limits">
              <h5>What it could not see</h5>
              {structured?.limits ? <p className="so-limits-model">{structured.limits}</p> : null}
              <p>{LIMITS_TEXT}</p>
              {structured?.dropped?.length ? (
                <p className="so-dropped">Left out of this answer: {structured.dropped.join('; ')}.</p>
              ) : null}
            </div>
            {earlier.length || selectedId !== null ? (
              <div className="so-card so-earlier">
                <h5>Earlier answers ({saved.length - 1})</h5>
                <ul>
                  {saved.map((review, index) =>
                    review.id === shown.id ? null : (
                      <li key={review.id}>
                        <button className="so-link" type="button" onClick={() => setSelectedId(index === 0 ? null : review.id)}>
                          {index === 0 ? 'The latest answer' : formatDateTime(review.created_at)}
                        </button>
                        <span className="so-fine">
                          {review.question ? `“${review.question}”` : 'Nothing written'} · {review.model}
                        </span>
                      </li>
                    ),
                  )}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
        {askRow}
      </>
    );
  } else {
    body = (
      <>
        {failureBox}
        {providerReady ? (
          <p className="coach-lede">
            {lede ??
              'An AI opinion on what turned this game and what to try next. It reads your note below, so write what you think happened or what you want to know first.'}
          </p>
        ) : null}
        {askRow}
      </>
    );
  }

  const sentDialog = sent ? (
    <DeckModal
      busy={false}
      className="so-sent-dialog"
      returnFocus={sent.opener}
      subtitle={
        <span className="so-fine">
          Exactly this text goes to {estimate?.provider_label ?? 'your AI provider'}: the game&apos;s record, with you
          and your opponent as &quot;You&quot; and &quot;Opponent&quot;. No names, account or game ids.
        </span>
      }
      title="What is sent"
      wide
      onClose={() => setSent(null)}
    >
      {sent.body === 'loading' ? (
        <p role="status">Loading…</p>
      ) : 'error' in sent.body ? (
        <p className="so-error" role="alert">
          {sent.body.error}
        </p>
      ) : (
        <pre className="so-sent-text">{sent.body.text}</pre>
      )}
    </DeckModal>
  ) : null;

  return (
    <div className="coach-part coach-ai" id="game-second-opinion">
      <div className="coach-part-head">
        <h4 className="coach-eyebrow coach-eyebrow-ai">AI Coach</h4>
        {meta}
      </div>
      {status === undefined ? null : <div className="coach-part-body">{body}</div>}
      {sentDialog}
    </div>
  );
}
