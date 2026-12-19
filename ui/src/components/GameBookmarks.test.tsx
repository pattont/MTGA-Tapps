import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameDetail, ReplayAvailability } from '../api';
import type { ReplayBookmark } from '../bookmarks';
import { BOOKMARK_UNDO_MS } from '../bookmarks';
import { parseReplayRoute } from '../routes';
import { GameDetailPage } from './GameDetailPage';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status });
}

function detail(replay: ReplayAvailability): GameDetail {
  const timing = { total_seconds: null, turns_timed: 0, avg_seconds: null };
  return {
    game: {
      game_id: 'g1',
      match_id: 'm1',
      game_number: 1,
      started_at: '2026-11-20T20:00:00',
      ended_at: null,
      duration_seconds: 600,
      total_turns: 9,
      player_turns: 5,
      opponent_turns: 4,
      outcome: 'loss',
      outcome_reason: null,
      raw_format: 'Ladder',
      format_label: 'Standard (Ranked)',
      best_of: 1,
      replay,
    },
    player: { role: 'player', deck_name: 'Golgari Midrange' },
    opponent: { role: 'opponent', colors: 'WU', color_label: 'Azorius' },
    participant_stats: [],
    opening_hand: [],
    drawn: [],
    draw_quality: { total_draws: 0, identified_draws: 0, land_draws: 0, land_draw_pct: null, is_flood: false },
    turn_timing: { player: { ...timing }, opponent: { ...timing } },
    turns: [],
    cards_played: [],
    opponent_cards: [],
    timeline: [],
    life_curve: [],
  } as unknown as GameDetail;
}

const MARKS: ReplayBookmark[] = [
  { id: 1, game_id: 'g1', row_id: 501, step: 2, turn: 4, t: 62, note: 'Way of the Pyromancer into open mana', created_at: '2026-11-20T21:00:00' },
  { id: 2, game_id: 'g1', row_id: null, step: 0, turn: 9, t: null, note: null, created_at: '2026-11-20T21:01:00' },
];

function stub(bookmarks: ReplayBookmark[], { ready = true, replay = 'recorded' as ReplayAvailability['state'] } = {}) {
  let list = [...bookmarks];
  const posts: { path: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { id?: number; note?: string; row_id?: number | null };
        posts.push({ path, body });
        if (path === '/api/replay-bookmarks/review') {
          list = list.map((mark) => mark.id === body.id ? { ...mark, pending: false } : mark);
          return json({ bookmark: list.find((mark) => mark.id === body.id) });
        }
        if (path === '/api/replay-bookmarks/remove') {
          const found = list.find((mark) => mark.id === body.id)!;
          list = list.filter((mark) => mark.id !== body.id);
          return json({ removed: found });
        }
        if (path === '/api/replay-bookmarks') {
          const made = { ...MARKS[0], id: 9, note: body.note ?? null };
          list = [...list, made];
          return json({ bookmark: made, created: true });
        }
      }
      if (path.startsWith('/api/replay-bookmarks?')) return json({ ready, game_id: 'g1', bookmarks: list, max: 50 });
      if (path.startsWith('/api/game?')) return json(detail({ state: replay, reason: replay === 'unavailable' ? 'no events' : null }));
      return json({});
    }),
  );
  return posts;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Game Detail: Bookmarks', () => {
  it('folds into one line, "Bookmarks (2)", closed until clicked', async () => {
    stub(MARKS);
    const user = userEvent.setup();
    render(<GameDetailPage gameId="g1" backHref="#overview" />);
    const toggle = await screen.findByRole('button', { name: 'Bookmarks (2)' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: /Bookmarks in this game/ })).toBeNull();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const block = screen.getByRole('region', { name: /Bookmarks in this game/ });
    expect(toggle).toHaveAttribute('aria-controls', block.id);
    await user.click(toggle);
    expect(screen.queryByRole('region', { name: /Bookmarks in this game/ })).toBeNull();
  });

  it('opens at first when the page is opened back from a bookmark\'s replay', async () => {
    stub(MARKS);
    render(<GameDetailPage gameId="g1" backHref="#overview" focusId="game-notes" />);
    expect(await screen.findByRole('region', { name: /Bookmarks in this game/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bookmarks (2)' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('lists each bookmark with its turn, time and note, opening the replay at the moment and coming back to Notes', async () => {
    stub(MARKS);
    render(<GameDetailPage gameId="g1" backHref="#overview" focusId="game-notes" />);
    const block = await screen.findByRole('region', { name: /Bookmarks in this game/ });
    const items = within(block).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Turn4');
    expect(items[0]).toHaveTextContent('Way of the Pyromancer into open mana');
    expect(items[0]).toHaveTextContent('1:02');
    expect(items[1]).toHaveTextContent('No note');
    const open = within(items[0]).getByRole('link', { name: 'Open in replay' });
    expect(open).toHaveClass('replay-wide-only');
    expect(open).not.toHaveAttribute('target');
    const route = parseReplayRoute(open.getAttribute('href')!);
    expect(route).toMatchObject({ gameId: 'g1', row: 501, step: 2, turn: 4 });
    expect(route?.returnHash).toContain('focus=game-notes');
    // A bookmark whose row is gone opens at its turn.
    expect(parseReplayRoute(within(items[1]).getByRole('link', { name: 'Open in replay' }).getAttribute('href')!)).toMatchObject({
      row: null,
      turn: 9,
    });
    // The list itself is not replay-wide-only: it shows on a narrow window too.
    expect(block).not.toHaveClass('replay-wide-only');
  });

  it('removes one at once and offers Undo for a few seconds', async () => {
    const posts = stub(MARKS);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<GameDetailPage gameId="g1" focusId="game-notes" />);
    const block = await screen.findByRole('region', { name: /Bookmarks in this game/ });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await user.click(within(block).getByRole('button', { name: 'Remove the bookmark at turn 4' }));
    await waitFor(() => expect(within(block).getAllByRole('listitem')).toHaveLength(1));
    expect(posts).toEqual([{ path: '/api/replay-bookmarks/remove', body: { id: 1 } }]);
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(within(block).getAllByRole('listitem')).toHaveLength(2));
    expect(posts[1]).toMatchObject({ path: '/api/replay-bookmarks', body: { row_id: 501, step: 2, turn: 4, note: 'Way of the Pyromancer into open mana' } });
    await user.click(within(block).getByRole('button', { name: 'Remove the bookmark at turn 9' }));
    await screen.findByRole('button', { name: 'Undo' });
    await act(async () => {
      vi.advanceTimersByTime(BOOKMARK_UNDO_MS + 50);
    });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('marks a pending bookmark reviewed without removing the replay pin', async () => {
    const posts = stub([{ ...MARKS[0], pending: true }]);
    const user = userEvent.setup();
    render(<GameDetailPage gameId="g1" focusId="game-notes" />);
    const block = await screen.findByRole('region', { name: /Bookmarks in this game/ });
    await user.click(within(block).getByRole('button', { name: 'Mark reviewed' }));
    await waitFor(() => expect(within(block).queryByRole('button', { name: 'Mark reviewed' })).toBeNull());
    expect(within(block).getAllByRole('listitem')).toHaveLength(1);
    expect(within(block).getByRole('link', { name: /Open in replay/ })).toBeInTheDocument();
    expect(posts).toEqual([{ path: '/api/replay-bookmarks/review', body: { id: 1 } }]);
  });

  it('says how to make one when the game has a replay and none', async () => {
    stub([]);
    render(<GameDetailPage gameId="g1" />);
    const hint = await screen.findByText('Bookmark moments while watching the replay.');
    expect(hint).toHaveClass('replay-wide-only');
    expect(screen.queryByRole('region', { name: /Bookmarks in this game/ })).toBeNull();
  });

  it('shows nothing with no replay and no bookmarks, or on a database without the table', async () => {
    stub([], { replay: 'unavailable' });
    const { unmount } = render(<GameDetailPage gameId="g1" />);
    await screen.findByRole('heading', { name: 'Notes & Reasons' });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/replay-bookmarks?game_id=g1', expect.anything()));
    expect(screen.queryByText(/Bookmark moments/)).toBeNull();
    unmount();
    stub(MARKS, { ready: false });
    render(<GameDetailPage gameId="g1" />);
    await screen.findByRole('heading', { name: 'Notes & Reasons' });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/replay-bookmarks?game_id=g1', expect.anything()));
    expect(screen.queryByText(/Bookmark/)).toBeNull();
  });
});
