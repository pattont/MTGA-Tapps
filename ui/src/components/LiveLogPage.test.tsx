import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LivePayload, LiveSeenCard } from '../api';
import { DEMO_LIVE } from '../stream/demo';
import { LiveLogPage } from './LiveLogPage';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('shows the player record only for a returning opponent, independently of deck colors', async () => {
  vi.useFakeTimers();
  const now = { ...DEMO_LIVE.now!, color_record: { label: 'Dimir', wins: 62, losses: 37 } };
  let body: LivePayload = { ...DEMO_LIVE, now: { ...now, head_to_head: null } };
  vi.stubGlobal('fetch', async () => Response.json(body));
  await act(async () => { render(<LiveLogPage />); });
  expect(screen.queryByText(/vs this player/)).toBeNull();
  expect(screen.getByText('Dimir', { selector: 'strong' }).parentElement).toHaveTextContent('62–37 vs Dimir decks');

  body = { ...body, now: { ...now, game_id: 'next', opponent_name: 'Rival', head_to_head: { wins: 2, losses: 1 } } };
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.getByText('2–1 vs this player')).toBeVisible();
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
  const opponentPanel = () => within(screen.getByRole('heading', { name: 'Opponent' }).closest('section')!);
  const railOrder = () => Array.from(document.querySelectorAll('.live-rail h3'), heading => heading.textContent);
  expect(railOrder()).toEqual(['Today', 'Opponent', "Today's Games"]);
  fireEvent.click(opponentPanel().getByRole('button', { name: 'Game 1' }));
  expect(screen.queryByRole('heading', { name: 'Our Decks' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Today details' }));
  expect(screen.getByRole('heading', { name: 'Our Decks' })).toBeVisible();
  expect(opponentPanel().getByText('Azorius Enchantments')).toBeVisible();
  expect(opponentPanel().getByRole('img', { name: 'Colors: W, U' })).toBeVisible();
  expect(screen.queryByText('Review game')).toBeNull();
  body = {
    ...live, tracker: { state: 'idle', session_id: 'demo' }, review_game_id: game.id,
    now: { ...live.now!, in_game: false, last_game_frozen: true },
  };
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(railOrder()).toEqual(['Today', 'Opponent', "Today's Games"]);
  expect(opponentPanel().getByRole('button', { name: 'Game 1' })).toHaveAttribute('aria-pressed', 'true');
  expect(opponentPanel().getByText('Azorius Enchantments')).toBeVisible();
  expect(screen.getAllByRole('heading', { name: 'Today' })).toHaveLength(1);
  expect(screen.getByRole('heading', { name: 'Our Decks' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Today details' })).toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Review game' })); });
  expect(fetch).toHaveBeenCalledWith('/api/live/review', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ game_id: game.id }),
  }));
  body = { ...body, now: { ...body.now!, opponent_deck: 'Mono-White Auras', opponent_colors: 'W' } };
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(opponentPanel().getByText('Mono-White Auras')).toBeVisible();
  expect(opponentPanel().getByRole('img', { name: 'Colors: W' })).toBeVisible();
  expect(screen.queryByText('Azorius Enchantments')).toBeNull();
  body = { ...body, review_game_id: undefined };
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.queryByText('Review game')).toBeNull();
});

it('keeps each result and replay under one BO3 heading, separate from a rematch against the same player', async () => {
  const game = { ...DEMO_LIVE.games[0], opponent_name: 'Rival', replay: { state: 'recorded' as const } };
  const games = [
    ...[3, 2, 1].map(n => ({
      ...game, id: `g${n}`, game_number: n, match_id: 'series', outcome: n === 1 ? 'loss' : 'win',
      match_result: 'win', match_wins: 2, match_losses: 1,
    })),
    { ...game, id: 'first', match_id: 'other', game_number: 1, match_result: 'win', match_wins: 0, match_losses: 1 },
    { ...game, id: 'single', match_id: 'single', best_of: 1 },
  ];
  vi.stubGlobal('fetch', async () => Response.json({ ...DEMO_LIVE, games }));
  render(<LiveLogPage />);
  const heading = await screen.findByRole('heading', { name: /BO3\s*vs Rival\s*Won 2–1/ });
  const series = within(heading.closest('li')!);
  expect(series.getAllByRole('listitem')).toHaveLength(3);
  for (const n of [3, 2, 1]) {
    const link = series.getByRole('link', { name: new RegExp(`Game ${n}`) });
    expect(link).toHaveAttribute('href', `#/game/g${n}?return=%23%2Flive`);
    expect(within(link).getByTitle(n === 1 ? 'Loss' : 'Win')).toBeVisible();
    expect(within(link.closest('li')!).getByRole('link', { name: 'Watch replay' }))
      .toHaveAttribute('href', `#/replay/g${n}?return=%23%2Flive`);
  }
  expect(screen.getByRole('heading', { name: /BO3\s*vs Rival\s*Match won/ })).toBeVisible();
  expect(screen.getByRole('link', { name: /vs Rival/ })).toHaveAttribute('href', '#/game/single?return=%23%2Flive');
});

it('keeps games without a matchup compact and omits normal draw status and unknown turn order', async () => {
  const games = [
    { ...DEMO_LIVE.games[0], deck_name: 'Big Red', is_flood: true, went_first: 1 },
    { ...DEMO_LIVE.games[1], deck_name: 'Green Ramp', went_first: null },
  ];
  vi.stubGlobal('fetch', async () => Response.json({ ...DEMO_LIVE, games }));
  render(<LiveLogPage />);
  const deck = await screen.findByText('Big Red');
  const line = within(deck.parentElement!);
  expect(line.getByText('Flood')).toHaveClass('badge-flood');
  const tag = within(deck.closest('a')!).getByTitle('On the play');
  expect(tag).toHaveClass('badge-play');
  expect(tag.previousElementSibling).toHaveClass('live-game-outcome', 'badge-loss');
  const unknown = screen.getByText('Green Ramp').closest('a')!;
  expect(unknown).toHaveTextContent('Green Ramp');
  expect(within(unknown).queryByTitle(/On the (play|draw)/)).toBeNull();
  expect(within(unknown).queryByText('Normal')).toBeNull();
});

it('keeps zone counts live and distinguishes prior reveals, new plays and saved matchups', async () => {
  vi.useFakeTimers();
  const game = { ...DEMO_LIVE.games[0], opponent_deck: 'Mono-White Auras', opponent_colors: 'W' };
  let body = { ...DEMO_LIVE, games: [game], now: { ...DEMO_LIVE.now!, opponent_seen: [] as LiveSeenCard[] } };
  vi.stubGlobal('fetch', async () => Response.json(body));
  await act(async () => { render(<LiveLogPage />); });
  const row = screen.getByText('Mono-White Auras').closest('a')!;
  expect(within(row).getByRole('img', { name: 'Colors: W' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Game 1' }));
  expect(screen.getByText('Duress').parentElement).toHaveTextContent('2× Duress');
  expect(screen.getByText('Negate')).toBeVisible();
  expect(screen.getByText('Revealed only')).toBeVisible();
  expect(screen.getByText('2 played')).toBeVisible();
  body = { ...body, now: { ...body.now, opponent_zones: { hand: 0 }, opponent_seen: DEMO_LIVE.now!.opponent_seen! } };
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.getByText('Hand')).toHaveTextContent('Hand0');
  expect(screen.getByText('Library')).toHaveTextContent('Library—');
  expect(screen.getByText('Negate')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Current' }));
  expect(screen.queryByText('Negate')).toBeNull();
  expect(screen.getByText('Deep-Cavern Bat').parentElement).toHaveClass('live-opp-fresh');
  await act(() => vi.advanceTimersByTimeAsync(4100));
  expect(screen.getByText('Deep-Cavern Bat').parentElement).not.toHaveClass('live-opp-fresh');
});

it('counts only new events while paused, then follows a late result and backs off between games', async () => {
  vi.useFakeTimers();
  const event = (id: number, text: string) => ({
    id, text, text_segments: [{ kind: 'text' as const, text }], at: '', turn_number: 2,
    player_life: 18, opponent_life: 7, actor_role: 'player', event_type: 'cast', phase: null, step: null,
  });
  const now = { ...DEMO_LIVE.now!, turn_started_at: new Date(Date.now() - 42000).toISOString() };
  let body: LivePayload = { ...DEMO_LIVE, now, events: [event(1, 'First spell')], seq: 1 };
  const fetch = vi.fn(async () => Response.json(body));
  vi.stubGlobal('fetch', fetch);
  await act(async () => { render(<LiveLogPage />); });
  expect(screen.getByText(/Turn 5 — You · 42 sec/)).toBeVisible();
  const feed = document.querySelector('.live-feed') as HTMLElement;
  Object.defineProperty(feed, 'scrollHeight', { configurable: true, value: 600 });
  feed.scrollTop = 40;
  fireEvent.scroll(feed);
  body = { ...body, events: [
    event(1, 'Corrected spell'),
    { ...event(2, 'Turn 2'), event_type: 'turn' },
    event(3, 'Second spell'),
  ], seq: 3 };
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.getByText('Corrected spell')).toBeVisible();
  expect(feed.scrollTop).toBe(40);
  fireEvent.click(screen.getByRole('button', { name: /Jump to latest · 1 new/ }));
  expect(feed.scrollTop).toBe(600);
  Object.defineProperty(feed, 'scrollHeight', { value: 690 });
  body = { ...body, tracker: { state: 'idle', session_id: 'demo' },
    now: { ...body.now!, in_game: false, last_game_frozen: true },
    games: [{ ...DEMO_LIVE.games[0], id: 'demo', outcome_reason: 'You conceded' }] };
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(feed.scrollTop).toBe(690);
  expect(screen.getAllByText(/Waiting for next match/)).toHaveLength(1);
  expect(screen.getAllByText('Watch replay')).toHaveLength(1);
  expect(screen.getByText(/You conceded/)).toHaveTextContent('9 turns');
  await act(() => vi.advanceTimersByTimeAsync(3000));
  fetch.mockClear();
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('rereads older corrections on tab return and once after the final live poll', async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const requests: string[] = [];
  let body: LivePayload = { ...DEMO_LIVE, seq: 50, events: [] };
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.startsWith('/api/live?')) requests.push(url);
    return Response.json(body);
  });
  try {
    await act(async () => { render(<LiveLogPage />); });
    await act(() => vi.advanceTimersByTimeAsync(500));
    visibility.mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(requests).toEqual(['/api/live?since=0&details=1', '/api/live?since=50&details=1']);
    visibility.mockReturnValue('visible');
    await act(async () => { fireEvent(document, new Event('visibilitychange')); });
    expect(requests.at(-1)).toBe('/api/live?since=0&details=1');
    body = { ...body, seq: 51, tracker: { state: 'idle', session_id: 'demo' },
      now: { ...body.now!, in_game: false, last_game_frozen: true } };
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(requests.slice(-3)).toEqual([
      '/api/live?since=50&details=1', '/api/live?since=0&details=1', '/api/live?since=51&details=1',
    ]);
  } finally {
    visibility.mockRestore();
  }
});
