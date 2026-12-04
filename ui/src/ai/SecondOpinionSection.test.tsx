import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AiReviewEstimate,
  AiReviewJob,
  AiReviewStatus,
  AiSavedReview,
  GameDetail,
  GameTimelineRow,
} from '../api';
import { resetCardImages } from './cardImages';
import { SecondOpinionSection } from './SecondOpinionSection';
import { VIEW_STORAGE_KEY } from './secondOpinion';

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status: 200, ...init });
}

function row(id: number, turn: number, type: string, text: string): GameTimelineRow {
  return {
    id,
    turn_number: turn,
    phase: null,
    step: null,
    event_type: type,
    actor_role: null,
    text,
    text_segments: [],
    player_life: 20 - turn,
    opponent_life: 20,
  };
}

const DETAIL = {
  game: {
    game_id: 'g1',
    match_id: 'm1',
    game_number: 1,
    started_at: '2026-11-20T20:00:00',
    ended_at: null,
    duration_seconds: 600,
    total_turns: 4,
    player_turns: 2,
    opponent_turns: 2,
    outcome: 'loss',
    outcome_reason: 'You conceded',
    raw_format: 'Ladder',
    format_label: 'Standard (Ranked)',
    best_of: 1,
    replay: { state: 'recorded', reason: null },
  },
  player: { role: 'player', deck_name: 'Test Deck', mulligans: 0 },
  opponent: { role: 'opponent' },
  participant_stats: [],
  opening_hand: [],
  mulligan_hands: [],
  drawn: [],
  turns: [],
  cards_played: [],
  opponent_cards: [],
  timeline: [
    row(100, 1, 'turn', 'Turn 1 - YOUR TURN'),
    row(101, 1, 'land', '[0:10] You: played [Forest (Land)]'),
    row(200, 2, 'turn', "Turn 2 - OPPONENT'S TURN"),
    row(201, 2, 'cast', '[0:30] Opponent: cast [Shock (Instant)] -> [you]'),
    row(300, 3, 'turn', 'Turn 3 - YOUR TURN'),
    row(301, 3, 'cast', '[0:40] You: cast [Llanowar Elves (Creature 1/1)]'),
  ],
  life_curve: [],
} as unknown as GameDetail;

function status(overrides: Partial<AiReviewStatus> = {}): AiReviewStatus {
  return {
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
    ...overrides,
  };
}

function estimate(overrides: Partial<AiReviewEstimate> = {}): AiReviewEstimate {
  return {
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
    cost: {
      about_usd: 0.0011,
      at_most_usd: 0.0029,
      priced: true,
      local: false,
      free_tier: false,
      pricing_url: null,
      source: 'models.dev',
    },
    ...overrides,
  };
}

function review(overrides: Partial<AiSavedReview> = {}): AiSavedReview {
  return {
    id: 7,
    kind: 'game',
    game_id: 'g1',
    question: 'Was turn 3 right?',
    provider: 'openai',
    provider_label: 'OpenAI',
    local: false,
    model: 'gpt-6-luna',
    cut_level: 0,
    status: 'structured',
    reply: {
      verdict: 'You lost the race after turn 3.',
      answer: 'Maybe: Elves on turn 3 was fine.',
      moments: [
        {
          turn: 3,
          title: 'Elves on three',
          card: 'Llanowar Elves',
          what_happened: 'You cast Llanowar Elves on T3.',
          assessment: 'good',
          advice: null,
        },
      ],
      takeaways: ['Keep the curve.'],
      confidence: 'medium',
      limits: 'The hand was hidden.',
    },
    text: '{}',
    scope: { total_turns: 4 },
    created_at: '2026-12-01T21:40:00',
    usage: { input_tokens: 3512, output_tokens: 1684, reasoning_tokens: 900, reported: true, cost_usd: 0.0012 },
    ...overrides,
  };
}

function job(overrides: Partial<AiReviewJob> = {}): AiReviewJob {
  return {
    id: 'job-1',
    kind: 'game',
    game_id: 'g1',
    state: 'running',
    step: 'reading',
    elapsed: 12,
    tokens_sent: 3700,
    chars_received: 0,
    provider: 'openai',
    provider_label: 'OpenAI',
    model: 'gpt-6-luna',
    local: false,
    error: null,
    error_code: null,
    error_hint: null,
    review: null,
    ...overrides,
  };
}

interface Stub {
  status?: AiReviewStatus;
  reviews?: AiSavedReview[];
  estimate?: AiReviewEstimate;
  job?: AiReviewJob;
}

function stub(options: Stub = {}) {
  const calls: { path: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path, body });
    if (path.startsWith('https://')) return new Response(null, { status: 404 });
    if (path === '/api/ai-review/status') return json(options.status ?? status());
    if (path.startsWith('/api/ai-review?')) return json({ ready: true, reviews: options.reviews ?? [], images: {} });
    if (path === '/api/ai-review/estimate') return json(options.estimate ?? estimate());
    if (path.startsWith('/api/ai-review/job')) return json(options.job ?? job());
    if (path === '/api/ai-review/cancel') return json({ cancelled: true });
    if (path === '/api/ai-review/start') return json(job(), { status: 202 });
    return json({});
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

async function renderSection(onShowTurn = vi.fn()) {
  await act(async () => {
    render(<SecondOpinionSection detail={DETAIL} returnHash="#/game/g1" onShowTurn={onShowTurn} />);
  });
  return onShowTurn;
}

beforeEach(() => {
  resetCardImages();
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Second opinion on Game Detail', () => {
  it('is absent while Game review (or all AI) is off', async () => {
    const calls = stub({ status: status({ features: { game: false, sideboard: true, losses: true } }) });
    await renderSection();
    expect(screen.queryByText('Second opinion')).not.toBeInTheDocument();
    expect(calls.map((call) => call.path)).toEqual(['/api/ai-review/status']);
  });

  it('links to Settings → AI when no provider is set up', async () => {
    stub({ status: status({ provider_ready: false, provider_missing: 'API key' }) });
    await renderSection();
    const link = await screen.findByRole('link', { name: 'Set up in Settings → AI' });
    expect(link).toHaveAttribute('href', '#/settings?section=settings-ai-group');
    expect(screen.queryByRole('button', { name: /Get a second opinion/u })).not.toBeInTheDocument();
  });

  it('can be drawn inside another section, under its own smaller heading', async () => {
    stub();
    const onAvailable = vi.fn();
    await act(async () => {
      render(
        <SecondOpinionSection embedded detail={DETAIL} returnHash="#/game/g1" onAvailable={onAvailable} onShowTurn={vi.fn()} />,
      );
    });
    const heading = await screen.findByRole('heading', { level: 4, name: 'Second opinion' });
    expect(heading.closest('.so-embedded')).toHaveAttribute('id', 'game-second-opinion');
    // No section of its own: the host's section holds it.
    expect(document.querySelector('section.dashboard-section')).toBeNull();
    expect(await screen.findByRole('button', { name: '✦ Get a second opinion' })).toBeEnabled();
    expect(onAvailable).toHaveBeenLastCalledWith(true);
  });

  it('tells its host when it is not drawn', async () => {
    stub({ status: status({ features: { game: false, sideboard: true, losses: true } }) });
    const onAvailable = vi.fn();
    await act(async () => {
      render(
        <SecondOpinionSection embedded detail={DETAIL} returnHash="#/game/g1" onAvailable={onAvailable} onShowTurn={vi.fn()} />,
      );
    });
    expect(onAvailable).toHaveBeenLastCalledWith(false);
    expect(document.querySelector('.so-embedded')).toBeNull();
  });

  it('shows the cost of a reasoning model before the click', async () => {
    stub();
    await renderSection();
    expect(await screen.findByText(/about 0\.1¢, at most 0\.3¢/iu)).toBeInTheDocument();
    expect(screen.getByText(/about 3,700 tokens, to OpenAI \(gpt-6-luna\)/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '✦ Get a second opinion' })).toBeEnabled();
  });

  it('says a local model is free', async () => {
    stub({
      status: status({ provider: 'lmstudio', provider_label: 'LM Studio', local: true }),
      estimate: estimate({
        local: true,
        provider_label: 'LM Studio',
        model: 'qwen3-8b',
        cost: { ...estimate().cost, local: true, about_usd: 0, at_most_usd: null },
      }),
    });
    await renderSection();
    expect(await screen.findByText('Free, runs on this computer.')).toBeInTheDocument();
  });

  it('links each moment to its turn in the replay and the timeline', async () => {
    stub({ reviews: [review()] });
    const onShowTurn = await renderSection();
    const replay = await screen.findByRole('link', { name: '▶ Replay turn 3' });
    expect(replay.getAttribute('href')).toContain('row=300');
    expect(replay.getAttribute('href')).toContain(`return=${encodeURIComponent('#/game/g1')}`);
    expect(replay).toHaveClass('replay-wide-only');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Show in timeline ↓' }));
    expect(onShowTurn).toHaveBeenCalledWith(3);
    // The log lines are the game's own rows.
    expect(screen.getByText('Llanowar Elves (Creature 1/1)')).toBeInTheDocument();
    expect(screen.getByText(/cost about 0\.1¢ \(OpenAI counted 3,512 tokens in, 1,684 out\)/u)).toBeInTheDocument();
  });

  it('remembers the Written view', async () => {
    stub({ reviews: [review()] });
    await renderSection();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Written' }));
    expect(window.localStorage.getItem(VIEW_STORAGE_KEY)).toBe('written');
    expect(screen.getByText('Your question first.')).toBeInTheDocument();
  });

  it('shows a plain reply as written, with its turns linked', async () => {
    stub({ reviews: [review({ status: 'plain', reply: null, text: 'You lost on turn 3. Keep removal.' })] });
    const onShowTurn = await renderSection();
    expect(await screen.findByText('Plain text')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'turn 3' }));
    expect(onShowTurn).toHaveBeenCalledWith(3);
  });

  it('picks up a running job on arrival, and Cancel posts to the job', async () => {
    const calls = stub({ status: status({ job: { id: 'job-1', kind: 'game', game_id: 'g1' } }) });
    await renderSection();
    expect(await screen.findByText('Sent 3,700 tokens to OpenAI')).toBeInTheDocument();
    expect(screen.getByText(/Model is reading the game/u)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(calls.some((call) => call.path === '/api/ai-review/cancel')).toBe(true));
    expect(calls.find((call) => call.path === '/api/ai-review/cancel')?.body).toEqual({ job: 'job-1' });
  });

  it('shows a failed request and offers to try again', async () => {
    stub({
      job: job({
        state: 'error',
        error: 'OpenAI did not accept the API key (401)',
        error_hint: 'Check it in Settings → AI provider.',
        error_code: 'auth',
      }),
    });
    await renderSection();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: '✦ Get a second opinion' }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('OpenAI did not accept the API key (401).')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
