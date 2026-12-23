import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LivePayload } from '../api';
import { DEMO_LIVE } from '../stream/demo';
import { LiveLogPage } from './LiveLogPage';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('refreshes a finished opponent deck and reopens the desktop review only while offered', async () => {
  vi.useFakeTimers();
  const game = { ...DEMO_LIVE.games[0], id: 'demo', outcome: 'win' };
  const live: LivePayload = {
    ...DEMO_LIVE,
    today: { ...DEMO_LIVE.today!, decks: [{ deck_name: 'Our deck', wins: 1, losses: 0 }] },
    now: { ...DEMO_LIVE.now!, opponent_seen: [], opponent_colors: 'WU', archetype_guess: null,
      deck_match: { name: 'Azorius Enchantments', source: 'list' } },
    games: [game],
  };
  let body = live;
  const fetch = vi.fn(async (url: string) => Response.json(url === '/api/live/review' ? { ok: true } : body));
  vi.stubGlobal('fetch', fetch);
  await act(async () => { render(<LiveLogPage />); });
  expect(screen.getByRole('heading', { name: 'Our Decks' })).toBeVisible();
  expect(screen.getByText('Azorius Enchantments')).toBeVisible();
  expect(screen.queryByText('Review game')).toBeNull();
  body = {
    ...live, tracker: { state: 'idle', session_id: 'demo' }, review_game_id: game.id,
    now: { ...live.now!, in_game: false, last_game_frozen: true },
  };
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.getByText('Azorius Enchantments')).toBeVisible();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Review game' })); });
  expect(fetch).toHaveBeenCalledWith('/api/live/review', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ game_id: game.id }),
  }));
  body = { ...body, now: { ...body.now!, opponent_deck: 'Mono-White Auras', opponent_colors: 'W' } };
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.getByText('Mono-White Auras')).toBeVisible();
  expect(screen.getByRole('img', { name: 'Colors: W' })).toBeVisible();
  expect(screen.queryByText('Azorius Enchantments')).toBeNull();
  body = { ...body, review_game_id: undefined };
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.queryByText('Review game')).toBeNull();
});
