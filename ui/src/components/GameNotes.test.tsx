import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiSavedReview, GameDetail } from '../api';
import { GameDetailPage } from './GameDetailPage';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status });
}

const TIMING = { total_seconds: null, turns_timed: 0, avg_seconds: null };

const DETAIL = {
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
  },
  player: { role: 'player', deck_name: 'My Deck' },
  opponent: { role: 'opponent', colors: 'WG', color_label: 'Selesnya' },
  annotation: { game_id: 'g1', note: 'Kept a two-lander.', tags: ['keep'] },
  participant_stats: [],
  opening_hand: [],
  drawn: [],
  draw_quality: { total_draws: 0, identified_draws: 0, land_draws: 0, land_draw_pct: null, is_flood: false },
  turn_timing: { player: TIMING, opponent: TIMING },
  turns: [],
  cards_played: [],
  opponent_cards: [],
  timeline: [],
  life_curve: [],
} as unknown as GameDetail;

const STATUS = {
  enabled: true,
  features: { game: true, sideboard: true, losses: true },
  provider: 'openai',
  provider_label: 'OpenAI',
  model: 'gpt-6-luna',
  local: false,
  provider_ready: true,
  provider_missing: null,
  context_tokens: 4096,
  timeout_seconds: 600,
  job: null,
};

const ESTIMATE = {
  input_tokens: 3700,
  input_chars: 14000,
  cut_level: 0,
  cut_text: null,
  fits: true,
  budget_tokens: 12000,
  max_tokens: 1500,
  folded_turns: [],
  provider: 'openai',
  provider_label: 'OpenAI',
  model: 'gpt-6-luna',
  local: false,
  provider_ready: true,
  provider_missing: null,
  context_tokens: 4096,
  cost: { about_usd: 0.0011, at_most_usd: null, priced: true, local: false, free_tier: false, pricing_url: null, source: 'models.dev' },
};

const REVIEW = {
  id: 7,
  kind: 'game',
  game_id: 'g1',
  question: 'Kept a two-lander.',
  provider: 'openai',
  provider_label: 'OpenAI',
  local: false,
  model: 'gpt-6-luna',
  cut_level: 0,
  status: 'structured',
  reply: {
    verdict: 'The keep cost you the game.',
    answer: 'Two lands on the draw is fine.',
    moments: [],
    takeaways: ['Mulligan two-landers on the play.'],
    confidence: 'medium',
    limits: null,
  },
  text: '{}',
  scope: { total_turns: 9 },
  created_at: '2026-12-01T21:40:00',
  usage: null,
} as unknown as AiSavedReview;

interface Sent {
  path: string;
  body: Record<string, unknown> | null;
  keepalive: boolean;
}

/** The dashboard: the game, the AI Coach (off unless `ai`), and annotation saves answered as stored. */
function stub({ ai = false, reviews = [] as AiSavedReview[], failSave = false } = {}) {
  const sent: Sent[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      if (init?.method === 'POST') sent.push({ path, body, keepalive: init.keepalive === true });
      if (path === '/api/game/annotation') {
        if (failSave) return new Response('database is locked', { status: 503 });
        return json({ game_id: 'g1', note: body?.note, tags: body?.tags });
      }
      if (path === '/api/ai-review/status') return ai ? json(STATUS) : json({ ...STATUS, features: { game: false } });
      if (path.startsWith('/api/ai-review?')) return json({ ready: true, reviews, images: {} });
      if (path === '/api/ai-review/estimate') return json(ESTIMATE);
      if (path === '/api/ai-review/start') {
        return json({ id: 'job-1', kind: 'game', game_id: 'g1', state: 'running', step: 'sending', elapsed: 0, tokens_sent: 3700 }, 202);
      }
      if (path.startsWith('/api/game?')) return json(DETAIL);
      return json({});
    }),
  );
  return sent;
}

const saves = (sent: Sent[]) => sent.filter((entry) => entry.path === '/api/game/annotation');

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('Game Detail: the note and tags save on their own', () => {
  it('has no Save button, sends nothing while typing, and saves when the note loses focus', async () => {
    const sent = stub();
    const user = userEvent.setup();
    render(<GameDetailPage gameId="g1" />);
    const note = await screen.findByRole('textbox', { name: 'Note' });
    expect(screen.queryByRole('button', { name: /Save/u })).toBeNull();
    await user.type(note, ' Should have mulled.');
    expect(saves(sent)).toHaveLength(0);
    await user.click(screen.getByRole('textbox', { name: 'Tags' }));
    await waitFor(() => expect(saves(sent)).toHaveLength(1));
    expect(saves(sent)[0].body).toEqual({ game_id: 'g1', note: 'Kept a two-lander. Should have mulled.', tags: ['keep'] });
    expect(await screen.findByText('Saved')).toHaveAttribute('role', 'status');
    // A blur with nothing changed sends nothing more.
    await user.click(note);
    await user.click(screen.getByRole('textbox', { name: 'Tags' }));
    expect(saves(sent)).toHaveLength(1);
  });

  it('saves the tags when they lose focus, keeping the note', async () => {
    const sent = stub();
    const user = userEvent.setup();
    render(<GameDetailPage gameId="g1" />);
    const tags = await screen.findByRole('textbox', { name: 'Tags' });
    await user.type(tags, ', mull');
    await user.click(screen.getByRole('textbox', { name: 'Note' }));
    await waitFor(() => expect(saves(sent)).toHaveLength(1));
    expect(saves(sent)[0].body).toEqual({ game_id: 'g1', note: 'Kept a two-lander.', tags: ['keep', 'mull'] });
  });

  it('says a failed save in the old words, as an alert', async () => {
    stub({ failSave: true });
    const user = userEvent.setup();
    render(<GameDetailPage gameId="g1" />);
    const note = await screen.findByRole('textbox', { name: 'Note' });
    await user.type(note, '!');
    await user.tab();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/^Save failed — HTTP 503/u);
  });

  it('sends unsaved text as the page is left', async () => {
    const sent = stub();
    const user = userEvent.setup();
    const { unmount } = render(<GameDetailPage gameId="g1" />);
    const note = await screen.findByRole('textbox', { name: 'Note' });
    await user.type(note, ' Tilted.');
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(saves(sent)).toEqual([
      { path: '/api/game/annotation', body: { game_id: 'g1', note: 'Kept a two-lander. Tilted.', tags: ['keep'] }, keepalive: true },
    ]);
    // Sent once: leaving the dashboard page afterwards sends nothing more.
    unmount();
    expect(saves(sent)).toHaveLength(1);
  });

  it('sends unsaved text when another dashboard page opens', async () => {
    const sent = stub();
    const user = userEvent.setup();
    const { unmount } = render(<GameDetailPage gameId="g1" />);
    await user.type(await screen.findByRole('textbox', { name: 'Note' }), ' Again.');
    unmount();
    expect(saves(sent)).toHaveLength(1);
    expect(saves(sent)[0]).toMatchObject({ keepalive: true, body: { note: 'Kept a two-lander. Again.' } });
  });
});

describe('Game Detail: the note and the AI Coach', () => {
  it('saves the note before asking, then asks with its words', async () => {
    const sent = stub({ ai: true });
    const user = userEvent.setup();
    render(<GameDetailPage gameId="g1" />);
    const note = await screen.findByRole('textbox', { name: 'Note' });
    await user.clear(note);
    await user.type(note, 'Was the attack on 4 right?');
    await user.click(await screen.findByRole('button', { name: '✦ Ask the AI Coach' }));
    await waitFor(() => expect(sent.some((entry) => entry.path === '/api/ai-review/start')).toBe(true));
    const paths = sent.map((entry) => entry.path);
    expect(paths.indexOf('/api/game/annotation')).toBeGreaterThanOrEqual(0);
    expect(paths.indexOf('/api/game/annotation')).toBeLessThan(paths.indexOf('/api/ai-review/start'));
    expect(sent.find((entry) => entry.path === '/api/ai-review/start')?.body).toEqual({
      kind: 'game',
      game_id: 'g1',
      question: 'Was the attack on 4 right?',
    });
  });

  it('adds a takeaway to the note on a new line and saves it at once', async () => {
    const sent = stub({ ai: true, reviews: [REVIEW] });
    const user = userEvent.setup();
    render(<GameDetailPage gameId="g1" />);
    const coach = await screen.findByRole('heading', { level: 3, name: 'AI Coach & Notes' });
    const section = coach.closest('section')!;
    await user.click(await within(section).findByRole('button', { name: 'Add to my note: Mulligan two-landers on the play.' }));
    await waitFor(() => expect(saves(sent)).toHaveLength(1));
    expect(saves(sent)[0].body).toEqual({
      game_id: 'g1',
      note: 'Kept a two-lander.\nMulligan two-landers on the play.',
      tags: ['keep'],
    });
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('Kept a two-lander.\nMulligan two-landers on the play.');
    expect(await within(section).findByText('Added')).toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: /Add to my note/u })).toBeNull();
  });
});
