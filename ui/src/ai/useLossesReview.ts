import { useEffect, useState } from 'react';
import type { AiLossesReview, AiLossesReviews, AiReviewEstimate, AiReviewJob, AiReviewStatus } from '../api';
import {
  cancelReviewJob,
  estimateLosses,
  fetchLossesReviews,
  fetchReviewStatus,
  previewLosses,
  startLosses,
  type LossesTarget,
} from './aiApi';
import { useAiJob } from './useAiJob';
import { failureOf, type SentText, type SuggestionFailure } from './useSideboardSuggestion';

/** The saved review's opponent key for a target (ai_losses.opponent_key): null for every opponent. */
export function targetOpponent(target: LossesTarget | null): string | null {
  if (!target) return null;
  const text = (target.group ?? target.opponent_deck ?? '').split(/\s+/u).filter(Boolean).join(' ');
  return text || null;
}

export interface LossesReview {
  /** Settings → AI and Losses review are both on: otherwise nothing shows. */
  enabled: boolean;
  /** The list has been read (the section waits for it before it shows). */
  loaded: boolean;
  providerReady: boolean;
  providerMissing: string | null;
  /** Losses with this deck in scope; the section shows from 3. */
  lossCount: number;
  record: AiLossesReviews['record'] | null;
  lossGames: AiLossesReviews['loss_games'];
  estimate: AiReviewEstimate | null;
  refresh?: () => void;
  estimateError: string | null;
  /** The newest saved review for this deck and opponent. */
  shown: AiLossesReview | null;
  saved: AiLossesReview[];
  job: AiReviewJob | null;
  failure: SuggestionFailure | null;
  notice: string | null;
  starting: boolean;
  cancelling: boolean;
  sent: SentText | null;
  start: () => void;
  cancel: () => void;
  showSent: () => void;
  closeSent: () => void;
}

/**
 * A losses review for one of the player's decks (against every opponent, or
 * one opponent deck): the switches and provider (`/api/ai-review/status`),
 * the saved reviews and the losses in scope, the cost of asking for `n`
 * losses (no request is made for it), and a running job, polled while the
 * page shows.
 */
export function useLossesReview(target: LossesTarget | null, n: number): LossesReview {
  // undefined while loading; null from a tracker without the AI Coach.
  const [status, setStatus] = useState<AiReviewStatus | null | undefined>(undefined);
  const [list, setList] = useState<{ key: string; value: AiLossesReviews | null } | null>(null);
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
  const [sent, setSent] = useState<SentText | null>(null);
  const deck = target?.deck ?? null;
  const opponent = targetOpponent(target);
  const listKey = target
    ? JSON.stringify({ deck: target.deck, group: target.group, opponent_deck: target.opponent_deck })
    : '';
  const estimateKey = target ? JSON.stringify({ target, n }) : '';

  // The switches and provider; read again for each deck and opponent, so a
  // review already being written for them is followed.
  useEffect(() => {
    let cancelled = false;
    fetchReviewStatus()
      .then((next) => {
        if (cancelled) return;
        setStatus(next);
        const running = next?.job;
        if (
          running &&
          running.kind === 'losses' &&
          running.deck === deck &&
          (running.opponent ?? null)?.toLowerCase() === opponent?.toLowerCase()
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
  }, [deck, opponent]);

  const enabled = status?.features?.losses === true;
  const providerReady = Boolean(status?.provider_ready);

  useEffect(() => {
    if (!enabled || !listKey) return undefined;
    const controller = new AbortController();
    fetchLossesReviews(JSON.parse(listKey) as LossesTarget, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setList({ key: listKey, value });
      })
      .catch(() => {
        if (!controller.signal.aborted) setList({ key: listKey, value: null });
      });
    return () => controller.abort();
  }, [enabled, listKey, listToken]);

  const current = list && list.key === listKey ? list.value : null;
  const lossCount = current?.loss_count ?? 0;

  useEffect(() => {
    if (!enabled || !providerReady || jobId || !estimateKey || !listKey || lossCount < 3) return undefined;
    const controller = new AbortController();
    estimateLosses(JSON.parse(estimateKey).target as LossesTarget, n, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setEstimate({ key: refresh + estimateKey, value, error: null });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setEstimate({ key: refresh + estimateKey, value: null, error: failureOf(error).message });
      });
    return () => controller.abort();
  }, [enabled, providerReady, jobId, refresh, estimateKey, listKey, n, lossCount]);

  const polled = useAiJob(jobId, (finished) => {
    setJobId(null);
    setStartedJob(null);
    setCancelling(false);
    if (!finished) return;
    if (finished.state === 'done') {
      setFailure(null);
      setListToken((token) => token + 1);
    } else if (finished.state === 'cancelled') {
      setNotice('Cancelled. Nothing was saved.');
    } else {
      setFailure({
        key: listKey,
        value: {
          message: finished.error ?? 'The request failed',
          hint: finished.error_hint,
          code: finished.error_code,
        },
      });
    }
  });
  const job = jobId ? (polled ?? startedJob) : null;
  const saved = current?.reviews ?? [];

  async function start() {
    if (!target || !shownEstimate?.value) return;
    setStarting(true);
    setFailure(null);
    setNotice(null);
    try {
      const next = await startLosses({ ...target, estimate_id: shownEstimate.value.estimate_id }, n);
      setStartedJob(next);
      setJobId(next.id);
    } catch (error: unknown) {
      reprice((i) => i + 1);
      setFailure({ key: listKey, value: failureOf(error) });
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
      const text = await previewLosses({ ...target, estimate_id: shownEstimate.value.estimate_id }, n);
      setSent((value) => (value ? { text } : value));
    } catch (error: unknown) {
      reprice((i) => i + 1);
      const message = failureOf(error).message;
      setSent((value) => (value ? { error: message } : value));
    }
  }

  const shownEstimate = estimate && estimate.key === refresh + estimateKey ? estimate : null;
  return {
    enabled,
    loaded: current !== null,
    providerReady,
    providerMissing: status?.provider_missing ?? null,
    lossCount,
    record: current?.record ?? null,
    lossGames: current?.loss_games ?? {},
    estimate: shownEstimate?.value ?? null,
    refresh: () => reprice((i) => i + 1),
    estimateError: shownEstimate?.error ?? null,
    shown: saved[0] ?? null,
    saved,
    job,
    failure: failure && failure.key === listKey ? failure.value : null,
    notice,
    starting,
    cancelling,
    sent,
    start: () => void start(),
    cancel: () => void cancel(),
    showSent: () => void showSent(),
    closeSent: () => setSent(null),
  };
}
