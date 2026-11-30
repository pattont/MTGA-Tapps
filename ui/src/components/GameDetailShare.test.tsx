import { act, fireEvent, render, screen } from '@testing-library/react';
import { use, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameShare } from '../api';
import { GameDetailPage, SHARE_EXTRAS_TIMEOUT_MS } from './GameDetailPage';

// A stand-in dialog: it waits for the share extras like the real one, and can fail.
const mode = vi.hoisted(() => ({ fail: false }));
vi.mock('../share/ShareDialog', () => ({
  default: function FakeShareDialog({ share, onReady }: { share: Promise<GameShare | null>; onReady?: () => void }) {
    if (mode.fail) throw new Error('chunk failed');
    const extras = use(share);
    useEffect(() => onReady?.(), [onReady]);
    return <div role="dialog" aria-label="Share this game">{extras ? `reason: ${extras.outcome_reason}` : 'no extras'}</div>;
  },
}));

const detail = {
  game: { game_id: 'g1', match_id: 'm1', game_number: 1, started_at: '2026-10-27T23:52:40', ended_at: null, duration_seconds: 275, total_turns: 6, player_turns: 3, opponent_turns: 3, outcome: 'win', outcome_reason: 'Opponent conceded', raw_format: 'Ladder', format_label: 'Standard Best-of-1 (Ranked)', best_of: 1, replay: { state: 'recorded', reason: null } },
  player: { role: 'player', deck_name: 'Gearwright Artifacts', went_first: 1, mulligans: 0, ending_life: 7 },
  opponent: { role: 'opponent', display_name: 'Quillfeather', deck_label: 'Temur', ending_life: 0 },
  participant_stats: [],
  opening_hand: [],
  drawn: [],
  draw_quality: { total_draws: 0, identified_draws: 0, land_draws: 0, land_draw_pct: null, is_flood: false },
  turn_timing: { player: { avg_seconds: null, total_seconds: null }, opponent: { avg_seconds: null, total_seconds: null } },
  turns: [],
  cards_played: [],
  opponent_cards: [],
  timeline: [],
  life_curve: [],
};

function stubFetch(share: (signal?: AbortSignal) => Promise<Response>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).startsWith('/api/game/share')) return share(init?.signal ?? undefined);
      if (String(url).startsWith('/api/game')) return new Response(JSON.stringify(detail), { status: 200 });
      return new Response('{}', { status: 404 });
    }),
  );
}

describe('Share on the game page', () => {
  beforeEach(() => {
    mode.fail = false;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the button busy until the dialog is up', async () => {
    let answer: (response: Response) => void = () => {};
    stubFetch(() => new Promise((resolve) => (answer = resolve)));
    render(<GameDetailPage gameId="g1" />);
    const button = await screen.findByRole('button', { name: 'Share' });
    expect(button).toHaveAttribute('aria-busy', 'false');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-busy', 'true');
    await act(async () => answer(new Response(JSON.stringify({ outcome_reason: 'Opponent conceded/disconnected' }), { status: 200 })));
    expect(await screen.findByRole('dialog', { name: 'Share this game' })).toHaveTextContent('reason: Opponent conceded/disconnected');
    expect(button).toHaveAttribute('aria-busy', 'false');
  });

  it('opens with what the page knows when the extras are slow', { timeout: 10_000 }, async () => {
    stubFetch(
      (signal) =>
        new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    render(<GameDetailPage gameId="g1" />);
    const button = await screen.findByRole('button', { name: 'Share' });
    // The dialog waits for its extras with use(): click and wait inside one act so it settles.
    await act(async () => {
      fireEvent.click(button);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(screen.queryByRole('dialog', { name: 'Share this game' })).not.toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve, SHARE_EXTRAS_TIMEOUT_MS));
    });
    expect(await screen.findByRole('dialog', { name: 'Share this game' })).toHaveTextContent('no extras');
  });

  it('keeps the page and says so when the dialog cannot load', async () => {
    mode.fail = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(async () => new Response('{}', { status: 200 }));
    render(<GameDetailPage gameId="g1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't open Share. Reload the page and try again.");
    expect(screen.getByRole('button', { name: 'Share' })).toHaveAttribute('aria-busy', 'false');
    expect(screen.getByRole('heading', { name: /Game/ })).toBeInTheDocument();
    quiet.mockRestore();
  });
});
