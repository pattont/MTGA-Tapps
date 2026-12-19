import { useCallback, useEffect, useState } from 'react';
import { fetchCollectionExportJob, startCollectionScan, type CollectionExportJob } from '../api';

const key = 'tapps.deckFinder.scan';
type Scan = { id: string; started: number };

function pending(): Scan | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (typeof value?.id === 'string' && value.id && Number.isFinite(value.started)) return value;
  } catch { /* Storage unavailable or malformed. */ }
  return null;
}

function remember(job: Scan | null) {
  try {
    if (job) sessionStorage.setItem(key, JSON.stringify(job));
    else sessionStorage.removeItem(key);
  } catch { /* The current page can still follow the job. */ }
}

/** Follow a scan across decks and resume polling after leaving Deck Finder. Only a click starts one. */
export function useCollectionScan(visible: boolean) {
  const [job, setJob] = useState(pending);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState('');
  const [generation, setGeneration] = useState(0);

  const finish = useCallback((error: string) => {
    remember(null);
    setJob(null);
    setMessage(error);
  }, []);

  const receive = useCallback((next: CollectionExportJob) => {
    if (next.state === 'running') {
      setMessage(next.detail);
    } else if (next.state === 'done') {
      finish('');
      setGeneration((value) => value + 1);
      setSuccess(next.duration_seconds == null ? 'Collection updated.' : `Collection updated in ${next.duration_seconds}s.`);
    } else {
      finish(next.detail);
    }
  }, [finish]);

  async function start() {
    if (job) return;
    const started = Date.now();
    setJob({ id: '', started });
    setSuccess('');
    setMessage('Starting scan…');
    try {
      const next = await startCollectionScan();
      if (next.state === 'running') {
        if (!next.job) throw new Error('No collection job returned.');
        const active = { id: next.job, started };
        remember(active);
        setJob(active);
      }
      receive(next);
    } catch (error) {
      finish(error instanceof Error ? error.message : 'Couldn’t start the collection scan.');
    }
  }

  useEffect(() => {
    if (!success) return;
    const timer = window.setTimeout(() => setSuccess(''), 5000);
    return () => window.clearTimeout(timer);
  }, [success]);

  useEffect(() => {
    if (!job?.id || !visible) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function poll(id: string) {
      try {
        const next = await fetchCollectionExportJob(id, controller.signal);
        if (controller.signal.aborted) return;
        receive(next);
        if (next.state === 'running') timer = window.setTimeout(() => void poll(id), 1000);
      } catch (error) {
        if (!controller.signal.aborted) finish(error instanceof Error ? error.message : 'Couldn’t check scan progress.');
      }
    }
    void poll(job.id);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [job, visible, finish, receive]);

  return { start, running: Boolean(job), started: job?.started, message, generation, success,
    dismiss: () => { setMessage(''); setSuccess(''); } };
}
