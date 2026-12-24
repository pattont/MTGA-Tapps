import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Sparkles } from 'lucide-react';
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
import { CostLine } from './CostLine';
import { JobProgress } from './JobProgress';
import { CoachTakeaways } from './CoachTakeaways';
import { MatchAnswer } from './MatchAnswer';
import { matchResultText } from '../share/matchReport';
import { CoachQuestion, type BookmarkChoice } from './CoachQuestion';
import { replayRouteHash } from '../routes';
import { readFullAnswer, writeFullAnswer } from './coachNote';
import { DecisionHighlights } from './DecisionHighlights';
import { useDecisionFocus } from './useDecisionFocus';
import { KeyMoments, QuestionAnswer, Verdict, type ReviewHands } from './KeyMoments';
import { ProviderMissing, SETTINGS_AI_HASH } from './ProviderMissing';
import {
  actualCostText,
  answeredBy,
  formatClock,
  highlightLabel,
  readView,
  reviewNotes,
  turnHeaderRowId,
  writeView,
  type ReviewView,
} from './secondOpinion';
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
 * Game Detail's AI Coach, the first part of "AI Coach and Review": an AI
 * opinion on this game, asked for with a click, with its size and cost shown
 * first. The question and optional saved notes are separate.
 * A saved answer shows the short version, the answer to what was written and
 * the takeaways; the rest folds behind "Show the full answer". Not rendered at
 * all while Settings → AI or Game review is off.
 */
type CoachProps = Parameters<typeof CoachPanel>[0];
export function SecondOpinionSection(props: CoachProps) {
  const { detail } = props;
  const games = detail.match_games ?? [];
  const completed =
    detail.game.best_of === 3 &&
    games.length >= 2 &&
    games.every((g, i) => g.game_number === i + 1 && ['win', 'loss', 'draw'].includes(g.outcome ?? '')) &&
    matchResultText(
      games.map((g) => g.outcome),
      detail.game.match_result,
    ).result;
  if (!completed) return <CoachPanel {...props} />;
  return <MatchScope key={detail.game.game_id} {...props} />;
}

function MatchScope(props: CoachProps) {
  const [status, setStatus] = useState(props.start?.status);
  const [choice, setChoice] = useState<'game' | 'match'>('match');
  useEffect(() => {
    if (status) return;
    const controller = new AbortController();
    fetchReviewStatus(controller.signal)
      .then((s) => {
        if (s) setStatus(s);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [status]);
  const features = status?.features;
  if (!features?.game && !features?.match) return null;
  const match = !!features.match && (choice === 'match' || !features.game);
  const choose =
    features.game && features.match ? (
      <div role="group" aria-label="Review scope" className="so-seg">
        <button type="button" aria-pressed={match} onClick={() => setChoice('match')}>
          Entire match
        </button>
        <button type="button" aria-pressed={!match} onClick={() => setChoice('game')}>
          This game
        </button>
      </div>
    ) : null;
  return <CoachPanel key={String(match)} {...props} match={match} initialStatus={status} choose={choose} />;
}

function CoachPanel({
  match = false,
  initialStatus,
  choose,
  detail,
  note,
  returnHash,
  onShowTurn,
  onAvailable,
  start: given,
  replayInNewTab = false,
  onAnswerSaved,
}: {
  match?: boolean;
  initialStatus?: AiReviewStatus;
  choose?: React.ReactNode;
  detail: GameDetail;
  /** The page's note: saved before asking, added to by a takeaway. */
  note: CoachNote;
  /** This game page: the replay's way back. */
  returnHash: string;
  /** Scroll the Timeline to a turn and highlight it. */
  onShowTurn: (turn: number) => void;
  /** Told whether the part is drawn at all (Game review on), so the host can name its section. */
  onAvailable?: (shown: boolean) => void;
  /** The status and saved answers the host read with the game, so the part is whole on its first paint. */
  start?: CoachStart;
  /** Replay links open a new tab, so the page the part sits on stays. */
  replayInNewTab?: boolean;
  /** A new answer was saved: the host's own list can read again. */
  onAnswerSaved?: () => void;
}) {
  const kind = match ? 'match' : 'game';
  const gameId = match ? detail.match_games![0].game_id : detail.game.game_id;
  const initial = initialStatus ?? given?.status;
  const [history, setHistory] = useState(true);
  const [shortLog, setShortLog] = useState(false);
  const [examples, setExamples] = useState(false);
  const fullId = `coach-full-${useId().replace(/:/gu, '')}`;
  // undefined while loading; null from a tracker without the AI Coach.
  const [status, setStatus] = useState<AiReviewStatus | null | undefined>(initial);
  const [reviews, setReviews] = useState<AiGameReviews | null>(match ? null : (given?.reviews ?? null));
  const [reviewsToken, setReviewsToken] = useState(0);
  const [jobId, setJobId] = useState<string | null>(() =>
    initial?.job?.kind === kind && initial.job.game_id === gameId ? initial.job.id : null,
  );
  // The host's reads stand in for this part's own first ones.
  const started = useRef(Boolean(initial));
  const [startedJob, setStartedJob] = useState<AiReviewJob | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rawEstimate, setEstimate] = useState<AiReviewEstimate | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [view, setViewState] = useState<ReviewView>(readView);
  const focus = useDecisionFocus();
  const [fullOpen, setFullOpen] = useState<boolean>(readFullAnswer);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  // "What is sent": the exact text, and the control to give focus back to.
  const [sent, setSent] = useState<{
    opener: HTMLElement | null;
    body: { text: string } | { error: string } | 'loading';
  } | null>(null);
  const [question, setQuestion] = useState('');
  const [notes, setNotes] = useState(false);
  const [bookmarks, setBookmarks] = useState<BookmarkChoice>('off');
  const [refresh, setRefresh] = useState(0);
  const options = useMemo(
    () => ({
      ...(match ? { kind: 'match' as const, history, short_log: false } : {}),
      include_notes: notes,
      focus_bookmarks: bookmarks !== 'off',
      bookmark_notes: bookmarks === 'notes',
    }),
    [notes, bookmarks, match, history],
  );
  const requestKey = JSON.stringify([gameId, question, options, notes && note.version, refresh]);
  const [priced, setPriced] = useState('');
  // The two prices come from one read. Switch the stamp and log together.
  const fullEstimate = priced === requestKey ? rawEstimate : null;
  const estimate =
    match && shortLog
      ? fullEstimate?.alternative
        ? { ...fullEstimate, ...fullEstimate.alternative }
        : null
      : fullEstimate;

  const checked = { ...options, ...(match ? { short_log: shortLog } : {}), estimate_id: estimate?.estimate_id };
  const noteRef = useRef(note);
  const savedRef = useRef(onAnswerSaved);
  useEffect(() => {
    noteRef.current = note;
    savedRef.current = onAnswerSaved;
  });

  useEffect(() => {
    if (started.current && !initialStatus) return undefined;
    let cancelled = false;
    fetchReviewStatus()
      .then((next) => {
        if (cancelled) return;
        setStatus(next);
        if (next?.job?.kind === kind && next.job.game_id === gameId) setJobId(next.job.id);
      })
      .catch(() => {
        if (!cancelled) setStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [gameId, kind, initialStatus]);

  const enabled = status?.features?.[kind] === true;
  const providerReady = Boolean(status?.provider_ready);

  useEffect(() => {
    if (!enabled || (!initialStatus && !match && given && reviewsToken === 0)) return undefined;
    const controller = new AbortController();
    fetchGameReviews(gameId, controller.signal, kind)
      .then((next) => {
        if (!controller.signal.aborted) setReviews(next);
      })
      .catch(() => {
        if (!controller.signal.aborted) setReviews({ ready: false, reviews: [] });
      });
    return () => controller.abort();
  }, [enabled, gameId, reviewsToken, kind, given, match, initialStatus]);

  // Only the currently priced question and sharing choices can be submitted.
  const firstEstimate = useRef(true);
  useEffect(() => {
    if (!enabled || !providerReady || jobId) return undefined;
    const controller = new AbortController();
    const wait = firstEstimate.current ? 0 : ESTIMATE_DEBOUNCE_MS;
    firstEstimate.current = false;
    const timer = window.setTimeout(() => {
      estimateGameReview(gameId, question, controller.signal, options)
        .then((next) => {
          if (controller.signal.aborted) return;
          setPriced(requestKey);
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
  }, [enabled, providerReady, jobId, gameId, question, options, requestKey]);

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
      setFailure({
        message: finished.error ?? 'The request failed',
        hint: finished.error_hint,
        code: finished.error_code,
      });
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
      if (!estimate || !(await noteRef.current.save()))
        throw new Error('Save the note before continuing. Nothing was sent');
      const next = await startGameReview(gameId, question, checked);
      setStartedJob(next);
      setJobId(next.id);
    } catch (error: unknown) {
      setRefresh((n) => n + 1);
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
      if (!estimate || !(await noteRef.current.save()))
        throw new Error('Save the note before continuing. Nothing was sent');
      const text = await previewGameReview(gameId, question, checked);
      setSent((current) => (current ? { ...current, body: { text } } : current));
    } catch (error: unknown) {
      setRefresh((n) => n + 1);
      const message = failureOf(error).message;
      setSent((current) => (current ? { ...current, body: { error: message } } : current));
    }
  }

  const structured = !match && shown?.status === 'structured' && shown.reply ? shown.reply : null;
  const context = structured ? reviewNotes(structured) : null;
  const hasMoments = Boolean(structured?.moments.length);
  const shortcuts = structured?.moments.filter((m) => !highlightLabel(m)) ?? [];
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
            {shown === saved[0] ? (match ? 'Saved with this match' : 'Saved with this game') : 'An earlier answer'} ·{' '}
            {formatDateTime(shown.created_at)}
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

  const blocked =
    !!jobId ||
    (match && (!reviews?.ready || !fullEstimate?.alternative || !estimate?.estimate_id)) ||
    !estimate ||
    !estimate.provider_ready ||
    !estimate.fits ||
    Boolean(estimate.spending_pause);

  const askButton = (
    <button
      className="so-button so-button-ai"
      disabled={starting || blocked}
      type="button"
      onClick={() => void start()}
    >
      {starting
        ? 'Starting…'
        : failure
          ? 'Try again'
          : saved.length
            ? 'Ask again'
            : match
              ? '✦ Review entire match'
              : '✦ Ask the AI Coach'}
    </button>
  );
  const onShowSent = () => void showSent(document.activeElement as HTMLElement | null);
  const exampleToggle = (
    <button
      className="coach-example-toggle"
      type="button"
      aria-expanded={examples}
      onClick={() => setExamples(!examples)}
    >
      Example questions <ChevronDown size={15} aria-hidden="true" />
    </button>
  );
  const askRow = providerReady ? (
    <div className="coach-ask">
      {match && reviews && !reviews.ready && (
        <span className="so-error">Could not load saved match reviews. Reopen this game before asking again.</span>
      )}
      {shown && <div>{exampleToggle}</div>}
      <CoachQuestion
        match={match}
        examples={examples}
        history={match && status?.features.sideboard && detail.opponent.matchup_name ? history : undefined}
        setHistory={setHistory}
        matchup={rawEstimate?.match}
        marked={estimate?.match?.marked ?? estimate?.coverage?.marked}
        {...{ question, setQuestion, notes, setNotes, bookmarks, setBookmarks }}
      />
      {estimateError && (
        <button type="button" className="so-link" onClick={() => setRefresh((n) => n + 1)}>
          Refresh estimate
        </button>
      )}
      <CostLine
        match={match}
        full={rawEstimate}
        estimate={estimate}
        short={shortLog}
        onChange={setShortLog}
        error={estimateError}
        onShowSent={onShowSent}
      >
        {askButton}
      </CostLine>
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
    body = (
      <JobProgress
        subject={match ? 'the match' : undefined}
        leaveNote={match ? 'The answer will be available from every game in this match.' : undefined}
        cancelling={cancelling}
        job={job}
        onCancel={() => void cancel()}
      />
    );
  } else if (shown) {
    body = (
      <>
        {failureBox}
        {match && (
          <MatchAnswer
            key={shown.id}
            review={shown}
            detail={detail}
            onShowTurn={onShowTurn}
            returnHash={returnHash}
            plans={!!status?.features.sideboard}
          />
        )}
        {!match && shown.question ? (
          <QuestionAnswer
            hands={hands}
            images={images}
            question={shown.question}
            reply={structured}
            onShowTurn={onShowTurn}
          />
        ) : null}
        {structured && <Verdict scope={shown.scope} images={images} reply={structured} />}
        {structured && (
          <DecisionHighlights
            moments={structured.moments}
            onOpen={(moment) => {
              setFullOpen(true);
              setViewState('moments');
              focus.jump({ moment });
            }}
          />
        )}
        {shortcuts.length > 0 && (!fullOpen || view === 'written') ? (
          <div className="coach-options">
            {shortcuts.map((m, i) => {
              const row = m.row_id ?? turnHeaderRowId(detail.timeline, m.turn);
              return (
                <div className="coach-jump" key={i}>
                  <button className="so-link" type="button" onClick={() => onShowTurn(m.turn)}>
                    T{m.turn} · {m.title || m.assessment}
                  </button>
                  {replayState(detail.game.replay) !== 'unavailable' && row != null && (
                    <a
                      className="so-replay-link replay-wide-only"
                      href={replayRouteHash(gameId, { row, turn: m.turn, returnHash })}
                      target={replayInNewTab ? '_blank' : undefined}
                      rel="noreferrer"
                    >
                      ▶ Replay
                    </a>
                  )}
                </div>
              );
            })}
          </div>
        ) : null}
        {structured || match ? null : <PlainReview text={shown.text} onShowTurn={onShowTurn} />}
        {structured && structured.takeaways.length ? (
          <CoachTakeaways
            items={!hasMoments || fullOpen ? structured.takeaways : structured.takeaways.slice(0, 1)}
            note={note.note}
            onAdd={note.append}
            onShowTurn={onShowTurn}
          />
        ) : null}
        {structured && hasMoments && (
          <div className="coach-fold">
            <button
              aria-controls={fullId}
              aria-expanded={fullOpen}
              className="coach-fold-button"
              type="button"
              onClick={toggleFull}
            >
              {fullOpen ? 'Hide the full answer' : 'Show the full answer'}
              <ChevronDown aria-hidden="true" className="coach-fold-chevron" />
            </button>
          </div>
        )}
        {structured && hasMoments && fullOpen && (
          <div className="coach-full" id={fullId}>
            <div aria-label="View" className="so-seg" role="group">
              <button aria-pressed={view === 'moments'} type="button" onClick={() => setView('moments')}>
                Key moments
              </button>
              <button aria-pressed={view === 'written'} type="button" onClick={() => setView('written')}>
                Written
              </button>
            </div>
            {view === 'moments' ? (
              <KeyMoments
                focus={focus}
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
        )}
        {context && (context.limits || context.dropped.length > 0) && (
          <details className="coach-disclosure" key={shown.id}>
            <summary>Review notes</summary>
            {context.limits && <p>{context.limits}</p>}
            {context.dropped.length > 0 && (
              <div>
                <strong>Omitted from the review</strong>
                <ul>
                  {context.dropped.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}
          </details>
        )}
        {earlier.length > 0 && (
          <details className="coach-disclosure so-earlier">
            <summary>
              {shown === saved[0] ? 'Earlier answers' : 'Other answers'} ({earlier.length})
            </summary>
            <ul>
              {saved.map((review, index) =>
                review.id === shown.id ? null : (
                  <li key={review.id}>
                    <button
                      className="so-link"
                      type="button"
                      onClick={() => setSelectedId(index === 0 ? null : review.id)}
                    >
                      {index === 0 ? 'The latest answer' : formatDateTime(review.created_at)}
                    </button>
                    <span className="so-fine">
                      {review.question ? `“${review.question}”` : 'General review'} · {review.model}
                    </span>
                  </li>
                ),
              )}
            </ul>
          </details>
        )}
        {askRow}
      </>
    );
  } else {
    body = (
      <>
        {failureBox}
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
          Exactly this text goes to {estimate?.provider_label ?? 'your AI provider'}: the {match ? 'match' : 'game'}{' '}
          record, with you and your opponent as &quot;You&quot; and &quot;Opponent&quot;. Known display names are
          filtered from typed text. Check for other personal details before sending.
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
        <div className="coach-heading">
          <h4 className="coach-eyebrow coach-eyebrow-ai">
            <Sparkles aria-hidden="true" size={17} />
            AI Coach
          </h4>
          {choose}
        </div>
        {!shown && providerReady && !running && exampleToggle}
        {meta}
      </div>
      {status === undefined ? null : <div className="coach-part-body">{body}</div>}
      {sentDialog}
    </div>
  );
}
