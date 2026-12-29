import { fetchNativeDeckJob, fetchNativeDeckStatus, type NativeDeckJob, type NativeDeckStatus } from './deckManagerApi';

/** One outstanding request per visible watcher. The server wakes it on completion.
 * Older servers and excess watchers get the original polling interval. */
export function watchNativeJob(id: string, update: (job: NativeDeckJob) => void, failed: (error: unknown) => void) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  async function poll() {
    try {
      const job = await fetchNativeDeckJob(id, controller.signal);
      if (controller.signal.aborted) return;
      update(job);
      if (job.state === 'running') timer = setTimeout(poll, job.waited ? 0 : 700);
    } catch (error) {
      if (!controller.signal.aborted) failed(error);
    }
  }
  void poll();
  return () => { controller.abort(); clearTimeout(timer); };
}

/** Only the first read and a new roster need the tile data. Deck Finder never needs it. */
export function watchNativeStatus(summary: boolean, interval: number, update: (status: NativeDeckStatus) => void,
  failed?: (error: unknown) => void) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  let previous: NativeDeckStatus | undefined;
  let last = '';
  async function poll() {
    try {
      const status = await fetchNativeDeckStatus(controller.signal, summary ? 'summary' : previous);
      if (controller.signal.aborted) return;
      const stamp = JSON.stringify({ ...status, decks: undefined, roster_omitted: undefined });
      if (stamp !== last || (!summary && !status.roster_omitted && status.connected)) {
        previous = status.roster_omitted && previous ? { ...status, decks: previous.decks } : status;
        last = stamp;
        update(previous);
      }
    } catch (error) {
      if (!controller.signal.aborted) failed?.(error);
    }
    if (!controller.signal.aborted) timer = setTimeout(poll, interval);
  }
  void poll();
  return () => { controller.abort(); clearTimeout(timer); };
}
