import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchStorePrices } from './storePrices';

const answer = (status: number, body: object) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('fetchStorePrices', () => {
  it('hands over an old list while a newer one downloads, then returns the newer one', async () => {
    vi.useFakeTimers();
    const replies = [
      answer(200, { status: 'ready', as_of: '2026-12-01 13:11:18', stale: true, refreshing: true, prices: { Opt: null } }),
      answer(200, { status: 'ready', as_of: '2026-12-07 13:11:18', stale: false, refreshing: false, prices: { Opt: null } }),
    ];
    vi.stubGlobal('fetch', vi.fn(async () => replies.shift()!));
    const onStale = vi.fn();
    const pending = fetchStorePrices('cardkingdom', ['Opt'], { onStale });
    await vi.advanceTimersByTimeAsync(1500);
    const result = await pending;
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(onStale.mock.calls[0][0]).toMatchObject({ asOf: '2026-12-01 13:11:18', stale: true });
    expect(result).toMatchObject({ asOf: '2026-12-07 13:11:18', stale: false });
  });

  it('returns an old list at once when no newer one is coming', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(200, {
      status: 'ready', as_of: '2026-12-01 13:11:18', stale: true, refreshing: false, prices: {},
    })));
    const onStale = vi.fn();
    expect(await fetchStorePrices('manapool', [], { onStale })).toMatchObject({ stale: true });
    expect(onStale).not.toHaveBeenCalled();
  });
});
