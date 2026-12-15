import { useEffect, useState } from 'react';
import { fetchCollectionExportJob, startCollectionScan, type CollectionExportJob } from '../api';

/** Keep following a scan when another deck is opened. Only a click starts one. */
export function useCollectionScan(visible: boolean) {
  const [job, setJob] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const [generation, setGeneration] = useState(0);

  function failed(error: unknown) {
    setJob(null);
    setRunning(false);
    setMessage(error instanceof Error ? error.message : 'Couldn’t update the collection.');
  }

  function receive(next: CollectionExportJob) {
    if (next.state === 'running') {
      setMessage(next.detail);
      return;
    }
    setRunning(false);
    setJob(null);
    if (next.state === 'done') {
      setGeneration((value) => value + 1);
      setMessage('');
    } else setMessage(next.detail);
  }

  async function start() {
    if (running) return;
    setRunning(true);
    setMessage('Starting scan…');
    try {
      const next = await startCollectionScan();
      if (next.state === 'running') {
        if (!next.job) throw new Error('No collection job returned.');
        setJob(next.job);
      }
      receive(next);
    } catch (error) {
      failed(error);
    }
  }

  useEffect(() => {
    if (!job || !visible) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function poll(id: string) {
      try {
        const next = await fetchCollectionExportJob(id, controller.signal);
        if (controller.signal.aborted) return;
        receive(next);
        if (next.state === 'running') timer = window.setTimeout(() => void poll(id), 1000);
      } catch (error) {
        if (!controller.signal.aborted) failed(error);
      }
    }
    void poll(job);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [job, visible]);

  return { start, running, message, generation };
}
