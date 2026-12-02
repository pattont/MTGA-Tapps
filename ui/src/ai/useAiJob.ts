import { useEffect, useRef, useState } from 'react';
import type { AiReviewJob } from '../api';
import { usePageVisible } from '../usePageVisible';
import { fetchReviewJob } from './aiApi';

export const JOB_POLL_MS = 1500;

/**
 * A Second opinion job, polled every 1.5 s while the page is visible. The
 * page passes the id it started, or the running job `status.job` names when
 * it loads (so leaving and coming back finds it). `onFinished` is called once
 * when the job is no longer running; a job the tracker no longer knows ends
 * as null.
 */
export function useAiJob(
  jobId: string | null,
  onFinished: (job: AiReviewJob | null) => void,
): AiReviewJob | null {
  const visible = usePageVisible();
  const [job, setJob] = useState<{ id: string; value: AiReviewJob } | null>(null);
  const finished = useRef<string | null>(null);
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onFinishedRef.current = onFinished;
  });

  useEffect(() => {
    if (!jobId || !visible || finished.current === jobId) return undefined;
    const controller = new AbortController();
    let timer: number | undefined;
    const poll = async () => {
      try {
        const next = await fetchReviewJob(jobId, controller.signal);
        if (controller.signal.aborted) return;
        if (next === null) {
          finished.current = jobId;
          onFinishedRef.current(null);
          return;
        }
        setJob({ id: jobId, value: next });
        if (next.state !== 'running') {
          finished.current = jobId;
          onFinishedRef.current(next);
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
        // A missed poll is tried again on the next tick.
      }
      timer = window.setTimeout(() => void poll(), JOB_POLL_MS);
    };
    void poll();
    return () => {
      controller.abort();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [jobId, visible]);

  return job && job.id === jobId ? job.value : null;
}
