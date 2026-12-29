import { afterEach, expect, it, vi } from 'vitest';
import { fetchNativeDeckJob, fetchNativeDeckStatus, type NativeDeckJob } from './deckManagerApi';
import { watchNativeJob, watchNativeStatus } from './nativeDeckPolling';

vi.mock('./deckManagerApi', () => ({ fetchNativeDeckJob: vi.fn(), fetchNativeDeckStatus: vi.fn() }));
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks(); });

it('keeps a single job request outstanding, spaces legacy responses and stops at completion', async () => {
  vi.useFakeTimers();
  let finish!: (job: NativeDeckJob) => void;
  vi.mocked(fetchNativeDeckJob)
    .mockResolvedValueOnce({ state: 'running', detail: 'No waiting slot' })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ state: 'done', detail: 'Done' });
  const update = vi.fn();
  const stop = watchNativeJob('id', update, vi.fn());
  await vi.advanceTimersByTimeAsync(699);
  expect(fetchNativeDeckJob).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(fetchNativeDeckJob).toHaveBeenCalledTimes(2);
  finish({ state: 'running', waited: true, detail: 'Still running' });
  await vi.advanceTimersByTimeAsync(1);
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'done' }));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(fetchNativeDeckJob).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
  stop();
});

it('reuses tiles without re-rendering for unchanged status, and cancels the timer on exit', async () => {
  vi.useFakeTimers();
  const full = { available: true, connected: true, busy: false, deck_screen_open: true,
    limit: 100, limit_reached: false, message: '', refreshed_at: 'read',
    decks: [{ id: 'one', name: 'First', format_name: '', main_count: 60 }] };
  const small = { ...full, roster_omitted: true, decks: [] };
  vi.mocked(fetchNativeDeckStatus).mockResolvedValueOnce(full).mockResolvedValueOnce(small)
    .mockResolvedValueOnce({ ...small, in_game: true });
  const update = vi.fn();
  const stop = watchNativeStatus(false, 5000, update);
  await vi.advanceTimersByTimeAsync(5000);
  expect(fetchNativeDeckStatus).toHaveBeenLastCalledWith(expect.any(AbortSignal), full);
  expect(update).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5000);
  expect(update).toHaveBeenCalledTimes(2);
  expect(update.mock.calls[1][0].decks).toBe(full.decks);
  stop();
  expect(vi.getTimerCount()).toBe(0);
});
