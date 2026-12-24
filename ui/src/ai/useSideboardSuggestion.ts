import { useEffect, useState } from 'react';
import type { AiReviewEstimate, AiReviewJob, AiReviewStatus, AiSideboardReview, AiSideboardReviews } from '../api';
import type { SideboardPlan } from '../sideboardApi';
import {
  ReviewRequestError,
  cancelReviewJob,
  estimateSideboard,
  fetchReviewStatus,
  fetchSideboardSuggestions,
  previewSideboard,
  startSideboard,
  type SideboardTarget,
} from './aiApi';
import { useAiJob } from './useAiJob';

export interface SuggestionFailure {
  message: string;
  hint: string | null;
  code: string | null;
}

export function failureOf(error: unknown): SuggestionFailure {
  if (error instanceof ReviewRequestError) return { message: error.message, hint: error.hint, code: error.code };
  return { message: error instanceof Error ? error.message : 'The request could not start', hint: null, code: null };
}

export type SentText = { text: string } | { error: string } | 'loading';

export interface SideboardSuggestion {
  /** Settings → AI and Sideboard plan are both on: otherwise nothing shows. */
  notes?: boolean;
  setNotes?: (v: boolean) => void;
  enabled: boolean;
  providerReady: boolean;
  providerMissing: string | null;
  estimate: AiReviewEstimate | null;
  refresh?: () => void;
  estimateError: string | null;
  /** The newest saved suggestion for this deck and group (null once hidden). */
  shown: AiSideboardReview | null;
  saved: AiSideboardReview[];
  images: AiSideboardReviews['images'];
  job: AiReviewJob | null;
  failure: SuggestionFailure | null;
  notice: string | null;
  starting: boolean;
  cancelling: boolean;
  sent: SentText | null;
  start: () => void;
  cancel: () => void;
  hide: () => void;
  showSent: () => void;
  closeSent: () => void;
}

/**
 * The AI sideboard suggestion for one of the player's decks against an
 * opponent deck: the switches and provider (`/api/ai-review/status`), the
 * saved suggestions for the deck and plan group, the cost of asking (no
 * request is made for it), and a running job, polled while the page shows.
 * It never saves a plan: the guide does that on the player's click.
 */
export function useSideboardSuggestion(target: SideboardTarget | null, group: string | null, plan: SideboardPlan | null): SideboardSuggestion {
  // undefined while loading; null from a tracker without the AI Coach.
  const [status, setStatus] = useState<AiReviewStatus | null | undefined>(undefined);
  const [list, setList] = useState<{ key: string; value: AiSideboardReviews } | null>(null);
  const [listToken, setListToken] = useState(0);
  const [refresh, reprice] = useState(0);
  const [estimate, setEstimate] = useState<{
    key: string;
    value: AiReviewEstimate | null;
    error: string | null;
  } | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [startedJob, setStartedJob] = useState<AiReviewJob | null>(null);
  const [failure, setFailure] = useState<{ key: string; value: SuggestionFailure } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [hiddenId, setHiddenId] = useState<number | null>(null);
  const [sent, setSent] = useState<SentText | null>(null);
  const deck = target?.deck ?? null;
  // Consent applies only to the saved note the player saw when they checked it.
  const [includedPlan, setIncludedPlan] = useState<SideboardPlan | null>(null);
  const notes = Boolean(plan?.note) && includedPlan === plan;
  const targetKey = target ? JSON.stringify({ ...target, include_notes: notes }) : '';
  const listKey = deck && group ? `${deck}\u0000${group}` : '';

  // The switches and provider; read again for each deck and group, so a
  // suggestion already being written for them is followed.
  useEffect(() => {
    let cancelled = false;
    fetchReviewStatus()
      .then((next) => {
        if (cancelled) return;
        setStatus(next);
        const running = next?.job;
        if (
          running &&
          running.kind === 'sideboard' &&
          running.deck === deck &&
          group &&
          running.opponent?.toLowerCase() === group.toLowerCase()
        ) {
          setJobId(running.id);
        }
      })
      .catch(() => {
        if (!cancelled) setStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [deck, group]);

  const enabled = status?.features?.sideboard === true;
  const providerReady = Boolean(status?.provider_ready);

  useEffect(() => {
    if (!enabled || !listKey || !deck || !group) return undefined;
    const controller = new AbortController();
    fetchSideboardSuggestions(deck, group, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setList({ key: listKey, value });
      })
      .catch(() => {
        if (!controller.signal.aborted) setList({ key: listKey, value: { ready: false, reviews: [] } });
      });
    return () => controller.abort();
  }, [enabled, listKey, deck, group, listToken]);

  useEffect(() => {
    if (!enabled || !providerReady || jobId || !targetKey) return undefined;
    const controller = new AbortController();
    estimateSideboard(JSON.parse(targetKey) as SideboardTarget, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setEstimate({ key: refresh + targetKey, value, error: null });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setEstimate({ key: refresh + targetKey, value: null, error: failureOf(error).message });
      });
    return () => controller.abort();
  }, [enabled, providerReady, jobId, refresh, targetKey]);

  const polled = useAiJob(jobId, (finished) => {
    setJobId(null);
    setStartedJob(null);
    setCancelling(false);
    if (!finished) return;
    if (finished.state === 'done') {
      setFailure(null);
      setHiddenId(null);
      setListToken((token) => token + 1);
    } else if (finished.state === 'cancelled') {
      setNotice('Cancelled. Nothing was saved.');
    } else {
      setFailure({
        key: targetKey,
        value: {
          message: finished.error ?? 'The request failed',
          hint: finished.error_hint,
          code: finished.error_code,
        },
      });
    }
  });
  const job = jobId ? (polled ?? startedJob) : null;
  const current = list && list.key === listKey ? list.value : null;
  const saved = current?.reviews ?? [];
  const newest = saved[0] ?? null;

  async function start() {
    if (!target || !shownEstimate?.value) return;
    setStarting(true);
    setFailure(null);
    setNotice(null);
    try {
      const next = await startSideboard({
        ...target,
        include_notes: notes,
        estimate_id: shownEstimate.value.estimate_id,
      });
      setStartedJob(next);
      setJobId(next.id);
    } catch (error: unknown) {
      reprice((i) => i + 1);
      setFailure({ key: targetKey, value: failureOf(error) });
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

  async function showSent() {
    if (!target || !shownEstimate?.value) return;
    setSent('loading');
    try {
      const text = await previewSideboard({
        ...target,
        include_notes: notes,
        estimate_id: shownEstimate.value.estimate_id,
      });
      setSent((value) => (value ? { text } : value));
    } catch (error: unknown) {
      reprice((i) => i + 1);
      const message = failureOf(error).message;
      setSent((value) => (value ? { error: message } : value));
    }
  }

  const shownEstimate = estimate && estimate.key === refresh + targetKey ? estimate : null;
  return {
    notes,
    setNotes: plan?.note ? (checked) => setIncludedPlan(checked ? plan : null) : undefined,
    enabled,
    providerReady,
    providerMissing: status?.provider_missing ?? null,
    estimate: shownEstimate?.value ?? null,
    refresh: () => reprice((i) => i + 1),
    estimateError: shownEstimate?.error ?? null,
    shown: newest && newest.id !== hiddenId ? newest : null,
    saved,
    images: current?.images ?? {},
    job,
    failure: failure && failure.key === targetKey ? failure.value : null,
    notice,
    starting,
    cancelling,
    sent,
    start: () => void start(),
    cancel: () => void cancel(),
    hide: () => setHiddenId(newest?.id ?? null),
    showSent: () => void showSent(),
    closeSent: () => setSent(null),
  };
}
