import { useEffect, useMemo, useRef, useState } from 'react';
import type { AiGameReviews, AiReviewEstimate, AiReviewJob, AiReviewStatus, AiSavedReview, GameDetail } from '../api';
import { DeckModal } from '../components/DeckModal';
import { Section } from '../components/Section';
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
import { CostLine, CutNotice } from './CostLine';
import { JobProgress } from './JobProgress';
import { KeyMoments, Verdict, type ReviewHands } from './KeyMoments';
import { ProviderMissing, SETTINGS_AI_HASH } from './ProviderMissing';
import { TurnText } from './ReviewParts';
import { LIMITS_TEXT, actualCostText, formatClock, readView, writeView, type ReviewView } from './secondOpinion';
import { useAiJob } from './useAiJob';
import { PlainReview, WrittenReview } from './WrittenReview';

export const ESTIMATE_DEBOUNCE_MS = 500;
const QUESTION_MAX = 600;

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

/**
 * Game Detail's Second opinion: an AI opinion on this game, asked for with a
 * click (and an optional question), with its size and cost shown first. Not
 * rendered at all while Settings → AI or Game review is off.
 */
export function SecondOpinionSection({
  detail,
  returnHash,
  onShowTurn,
  embedded = false,
  onAvailable,
}: {
  detail: GameDetail;
  /** This game page: the replay's way back. */
  returnHash: string;
  /** Scroll the Timeline to a turn and highlight it. */
  onShowTurn: (turn: number) => void;
  /** Drawn as a block inside another section (the game page's notes), under its own heading. */
  embedded?: boolean;
  /** Told whether the block is drawn at all (Game review on), so the host can name its section. */
  onAvailable?: (shown: boolean) => void;
}) {
  const gameId = detail.game.game_id;
  // undefined while loading; null from a tracker without Second opinion.
  const [status, setStatus] = useState<AiReviewStatus | null | undefined>(undefined);
  const [reviews, setReviews] = useState<AiGameReviews | null>(null);
  const [reviewsToken, setReviewsToken] = useState(0);
  const [jobId, setJobId] = useState<string | null>(null);
  const [startedJob, setStartedJob] = useState<AiReviewJob | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [estimate, setEstimate] = useState<AiReviewEstimate | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [view, setViewState] = useState<ReviewView>(readView);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  // "What is sent": the exact text, and the control to give focus back to.
  const [sent, setSent] = useState<{
    opener: HTMLElement | null;
    body: { text: string } | { error: string } | 'loading';
  } | null>(null);

  useEffect(() => {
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
    if (!enabled) return undefined;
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

  // The size and cost of what a click would send: on arrival and as the question changes.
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
  }, [enabled, providerReady, jobId, gameId, question]);

  const polled = useAiJob(jobId, (finished) => {
    setJobId(null);
    setStartedJob(null);
    setCancelling(false);
    if (!finished) return;
    if (finished.state === 'done') {
      setQuestion('');
      setSelectedId(null);
      setFailure(null);
      setReviewsToken((token) => token + 1);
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
      const next = await startGameReview(gameId, question);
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

  async function showSent(opener: HTMLElement | null) {
    setSent({ opener, body: 'loading' });
    try {
      const text = await previewGameReview(gameId, question);
      setSent((current) => (current ? { ...current, body: { text } } : current));
    } catch (error: unknown) {
      const message = failureOf(error).message;
      setSent((current) => (current ? { ...current, body: { error: message } } : current));
    }
  }

  const structured = shown?.status === 'structured' && shown.reply ? shown.reply : null;
  const running = Boolean(job);
  const cost = shown ? actualCostText(shown) : null;
  const badge = (
    <>
      <span className="so-ai-tag">AI</span>
      {shown && !running ? (
        <>
          {shown.status === 'plain' ? <span className="so-plain-tag">Plain text</span> : null}
          <span className="so-saved">
            <span>
              {shown === saved[0] ? 'Saved with this game' : 'An earlier answer'} · {formatDateTime(shown.created_at)}
              {cost ? ` · ${cost}` : ''}
            </span>
          </span>
        </>
      ) : null}
    </>
  );
  const headingAction = running && job ? (
    <span className="so-clock" aria-label="Waiting for">
      {formatClock(job.elapsed)}
    </span>
  ) : structured ? (
    <div aria-label="View" className="so-seg" role="group">
      <button aria-pressed={view === 'moments'} type="button" onClick={() => setView('moments')}>
        Key moments
      </button>
      <button aria-pressed={view === 'written'} type="button" onClick={() => setView('written')}>
        Written
      </button>
    </div>
  ) : undefined;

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

  const tooLong = estimate !== null && !estimate.fits;
  const askBox = (compact: boolean) =>
    providerReady ? (
      <div className={compact ? 'so-ask so-ask-compact' : 'so-ask'}>
        <label className="so-ask-label">
          <span className="so-visually-hidden">Your question (optional)</span>
          <textarea
            maxLength={QUESTION_MAX}
            placeholder={
              compact ? 'Ask about a turn, a play or your hand' : 'Optional: ask something (e.g. Should I have kept this hand?)'
            }
            rows={compact ? 3 : 2}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
          />
        </label>
        {estimate ? <CutNotice estimate={estimate} /> : null}
        <CostLine error={estimateError} estimate={estimate} onShowSent={() => void showSent(document.activeElement as HTMLElement | null)} />
        <div className="so-row">
          <button className="so-button so-button-ai" disabled={starting || tooLong} type="button" onClick={() => void start()}>
            {starting ? 'Starting…' : failure ? 'Try again' : saved.length ? 'Ask again' : '✦ Get a second opinion'}
          </button>
          {saved.length ? (
            <span className="so-fine">
              The answer replaces this one; {saved.length === 1 ? 'the earlier one stays' : 'earlier ones stay'} under
              Earlier ({saved.length}).
            </span>
          ) : null}
          {notice ? (
            <span className="so-fine" role="status">
              {notice}
            </span>
          ) : null}
        </div>
      </div>
    ) : (
      <ProviderMissing missing={status?.provider_missing ?? null} />
    );

  let body;
  if (running && job) {
    body = <JobProgress cancelling={cancelling} job={job} onCancel={() => void cancel()} />;
  } else if (shown) {
    body = (
      <div className="so-grid">
        <div className="so-main">
          {failureBox}
          {structured ? (
            <>
              <Verdict images={images} model={shown.model} providerLabel={shown.provider_label} reply={structured} />
              {view === 'moments' ? (
                <KeyMoments
                  gameId={gameId}
                  hands={hands}
                  images={images}
                  question={shown.question}
                  replayAvailable={replayState(detail.game.replay) !== 'unavailable'}
                  reply={structured}
                  returnHash={returnHash}
                  timeline={detail.timeline}
                  onShowTurn={onShowTurn}
                />
              ) : (
                <WrittenReview question={shown.question} reply={structured} onShowTurn={onShowTurn} />
              )}
            </>
          ) : (
            <>
              {shown.question ? (
                <div className="so-question so-question-plain">
                  <span className="so-asked">You asked</span>
                  {shown.question}
                </div>
              ) : null}
              <PlainReview text={shown.text} onShowTurn={onShowTurn} />
            </>
          )}
        </div>
        <aside className="so-side" aria-label="About this answer">
          {structured && structured.takeaways.length ? (
            <div className="so-card">
              <h5>Take away</h5>
              <ol className="so-takeaways">
                {structured.takeaways.map((item, index) => (
                  <li key={index}>
                    <span>
                      <TurnText text={item} onShowTurn={onShowTurn} />
                    </span>
                  </li>
                ))}
              </ol>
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
          <div className="so-card">
            <h5>Ask about this game</h5>
            {askBox(true)}
          </div>
          {earlier.length || selectedId !== null ? (
            <div className="so-card so-earlier">
              <h5>Earlier ({saved.length - 1})</h5>
              <ul>
                {saved.map((review, index) =>
                  review.id === shown.id ? null : (
                    <li key={review.id}>
                      <button className="so-link" type="button" onClick={() => setSelectedId(index === 0 ? null : review.id)}>
                        {index === 0 ? 'The latest answer' : formatDateTime(review.created_at)}
                      </button>
                      <span className="so-fine">
                        {review.question ? `“${review.question}”` : 'No question'} · {review.model}
                      </span>
                    </li>
                  ),
                )}
              </ul>
            </div>
          ) : null}
        </aside>
      </div>
    );
  } else {
    body = (
      <div className="so-ready">
        {failureBox}
        {askBox(false)}
      </div>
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

  if (embedded) {
    return (
      <div className="so-embedded" id="game-second-opinion">
        <div className="so-embedded-head">
          <div className="section-title-row">
            <h4>Second opinion</h4>
            {badge}
          </div>
          {headingAction}
        </div>
        {status === undefined ? null : <div className="so-wrap">{body}</div>}
        {sentDialog}
      </div>
    );
  }

  return (
    <Section badge={badge} headingAction={headingAction} id="game-second-opinion" title="Second opinion">
      {status === undefined ? null : <div className="so-wrap">{body}</div>}
      {sentDialog}
    </Section>
  );
}
