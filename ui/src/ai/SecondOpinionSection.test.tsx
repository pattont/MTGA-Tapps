import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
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
import { FULL_ANSWER_STORAGE_KEY } from './coachNote';
import type { CoachNote } from './SecondOpinionSection';
import type { NoteAppendOutcome } from '../useGameNote';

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
    budget_tokens: 16000,
    max_tokens: 16000,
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

function noteOf(text = '', overrides: Partial<CoachNote> = {}): CoachNote {
  return {
    note: text,
    version: 0,
    save: vi.fn(async () => true),
    append: vi.fn(async (): Promise<NoteAppendOutcome> => 'added'),
    ...overrides,
  };
}

async function renderSection({ onShowTurn = vi.fn(), note = noteOf(), onAvailable = vi.fn() } = {}) {
  await act(async () => {
    render(<SecondOpinionSection detail={DETAIL} note={note} returnHash="#/game/g1" onAvailable={onAvailable} onShowTurn={onShowTurn} />);
  });
  return { onShowTurn, note, onAvailable };
}

beforeEach(() => {
  resetCardImages();
  window.localStorage.clear();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('AI Coach on Game Detail', () => {
  it('is absent while Game review (or all AI) is off, and tells its host', async () => {
    const calls = stub({ status: status({ features: { game: false, sideboard: true, losses: true } }) });
    const { onAvailable } = await renderSection();
    expect(screen.queryByText('AI Coach')).not.toBeInTheDocument();
    expect(document.querySelector('#game-second-opinion')).toBeNull();
    expect(calls.map((call) => call.path)).toEqual(['/api/ai-review/status']);
    expect(onAvailable).toHaveBeenLastCalledWith(false);
  });

  it('is one sentence and the Settings link when no provider is set up', async () => {
    stub({ status: status({ provider_ready: false, provider_missing: 'API key' }) });
    await renderSection();
    const link = await screen.findByRole('link', { name: 'Set up in Settings → AI' });
    expect(link).toHaveAttribute('href', '#/settings?section=settings-ai-group');
    expect(screen.getByText(/once it has an AI provider.*no API key is set yet\./u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ask the AI Coach/u })).not.toBeInTheDocument();
  });

  it('is a part under an AI Coach eyebrow, with no text box of its own', async () => {
    stub();
    const { onAvailable } = await renderSection();
    const heading = await screen.findByRole('heading', { level: 4, name: 'AI Coach' });
    expect(heading).toHaveClass('coach-eyebrow');
    expect(heading.closest('#game-second-opinion')).not.toBeNull();
    // No section of its own: the page's section holds it.
    expect(document.querySelector('section.dashboard-section')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText(/It reads your note below/u)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '✦ Ask the AI Coach' })).toBeEnabled();
    expect(onAvailable).toHaveBeenLastCalledWith(true);
  });

  it('pauses game reviews at the monthly limit', async () => {
    stub({ estimate: estimate({ spending_pause: 'Hosted AI paused.' }) });
    await renderSection();
    expect(await screen.findByRole('link', { name: 'Manage AI spending' })).toHaveAttribute('href', '#/settings?section=settings-ai-group');
    expect(screen.getByRole('button', { name: '✦ Ask the AI Coach' })).toBeDisabled();
  });

  it('shows the cost of a reasoning model before the click', async () => {
    stub();
    await renderSection();
    expect(await screen.findByText(/about 0\.1¢, at most 0\.3¢/iu)).toBeInTheDocument();
    expect(screen.getByText(/about 3,700 tokens, to OpenAI \(gpt-6-luna\)/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '✦ Ask the AI Coach' })).toBeEnabled();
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

  it('saves the note, then asks with it as the question; the estimate uses the same question', async () => {
    const calls = stub();
    const order: string[] = [];
    const note = noteOf('  Should I have kept this hand?\n', {
      save: vi.fn(async () => {
        order.push('save');
        return true;
      }),
    });
    await renderSection({ note });
    await screen.findByText(/about 0\.1¢/iu);
    expect(calls.find((call) => call.path === '/api/ai-review/estimate')?.body).toEqual({
      kind: 'game',
      game_id: 'g1',
      question: 'Should I have kept this hand?',
    });
    const user = userEvent.setup();
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementationOnce(async (url, init) => {
      order.push(String(url));
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ path: String(url), body });
      return json(job(), { status: 202 });
    });
    await user.click(screen.getByRole('button', { name: '✦ Ask the AI Coach' }));
    await waitFor(() => expect(calls.some((call) => call.path === '/api/ai-review/start')).toBe(true));
    expect(order.slice(0, 2)).toEqual(['save', '/api/ai-review/start']);
    expect(calls.find((call) => call.path === '/api/ai-review/start')?.body).toEqual({
      kind: 'game',
      game_id: 'g1',
      question: 'Should I have kept this hand?',
    });
  });

  it('asks with no question when the note is empty or longer than the cap', async () => {
    const calls = stub();
    const long = 'x'.repeat(601);
    await renderSection({ note: noteOf(long) });
    expect(await screen.findByText(/Your note is over 600 characters/u)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '✦ Ask the AI Coach' }));
    await waitFor(() => expect(calls.some((call) => call.path === '/api/ai-review/start')).toBe(true));
    expect(calls.find((call) => call.path === '/api/ai-review/start')?.body).toEqual({ kind: 'game', game_id: 'g1' });
    expect(calls.find((call) => call.path === '/api/ai-review/estimate')?.body).toEqual({ kind: 'game', game_id: 'g1' });
  });

  it('saves the note before showing what is sent, with the same question', async () => {
    const calls = stub();
    const note = noteOf('Was turn 3 right?');
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const path = String(url);
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ path, body });
      if (path === '/api/ai-review/status') return json(status());
      if (path.startsWith('/api/ai-review?')) return json({ ready: true, reviews: [], images: {} });
      if (path === '/api/ai-review/estimate') return json(estimate());
      if (path === '/api/ai-review/preview') return json({ text: 'GAME\nQUESTION\nWas turn 3 right?' });
      return json({});
    });
    await renderSection({ note });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'What is sent' }));
    expect(await screen.findByText(/QUESTION/u)).toBeInTheDocument();
    expect(note.save).toHaveBeenCalled();
    expect(calls.find((call) => call.path === '/api/ai-review/preview')?.body).toEqual({
      kind: 'game',
      game_id: 'g1',
      question: 'Was turn 3 right?',
    });
  });

  it('shows the short version, what you wrote and the takeaways; the rest folds', async () => {
    stub({ reviews: [review()] });
    await renderSection();
    expect(await screen.findByText('You lost the race after turn 3.')).toBeInTheDocument();
    expect(screen.getByText('You wrote')).toBeInTheDocument();
    expect(screen.queryByText('You asked')).toBeNull();
    expect(screen.getByText('Was turn 3 right?')).toBeInTheDocument();
    expect(document.querySelector('.so-answer')).toHaveTextContent('Maybe: Elves on turn 3 was fine.');
    expect(screen.getByText('Keep the curve.')).toBeInTheDocument();
    // Ask again and its cost stay outside the fold.
    expect(screen.getByRole('button', { name: 'Ask again' })).toBeInTheDocument();
    expect(await screen.findByText(/about 0\.1¢, at most 0\.3¢/iu)).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Show the full answer' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('What it could not see')).toBeNull();
    expect(screen.queryByRole('link', { name: '▶ Replay turn 3' })).toBeNull();
    const user = userEvent.setup();
    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide the full answer' })).toHaveAttribute('aria-expanded', 'true');
    expect(window.localStorage.getItem(FULL_ANSWER_STORAGE_KEY)).toBe('open');
    expect(screen.getByText('What it could not see')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '▶ Replay turn 3' })).toBeInTheDocument();
  });

  it('opens the full answer when it was left open, and links each moment to the replay and the timeline', async () => {
    window.localStorage.setItem(FULL_ANSWER_STORAGE_KEY, 'open');
    stub({ reviews: [review()] });
    const { onShowTurn } = await renderSection();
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

  it('remembers the Written view, inside the full answer', async () => {
    window.localStorage.setItem(FULL_ANSWER_STORAGE_KEY, 'open');
    stub({ reviews: [review()] });
    await renderSection();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Written' }));
    expect(window.localStorage.getItem(VIEW_STORAGE_KEY)).toBe('written');
    expect(screen.getByText('Turn 3: Elves on three.')).toBeInTheDocument();
    // The answer and the takeaways are above the fold, not repeated as prose.
    expect(screen.queryByText('To what you wrote.')).toBeNull();
    expect(screen.queryByText('For next time.')).toBeNull();
  });

  it('adds a takeaway to the note, and reads Added once the note holds it', async () => {
    stub({ reviews: [review()] });
    const note = noteOf('Kept a two-lander.');
    await renderSection({ note });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add to my note: Keep the curve.' }));
    expect(note.append).toHaveBeenCalledWith('Keep the curve.');
    cleanup();
    await renderSection({ note: noteOf('Kept a two-lander.\nKeep the curve.') });
    expect(await screen.findByText('Added')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add to my note/u })).toBeNull();
  });

  it('adds nothing and says so when the note would pass its cap', async () => {
    stub({ reviews: [review()] });
    const note = noteOf('Kept.', { append: vi.fn(async (): Promise<NoteAppendOutcome> => 'too-long') });
    await renderSection({ note });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add to my note: Keep the curve.' }));
    expect(await screen.findByText('Your note would pass 4,000 characters, so nothing was added.')).toBeInTheDocument();
  });

  it('shows a plain reply as written, with its turns linked', async () => {
    stub({ reviews: [review({ status: 'plain', reply: null, text: 'You lost on turn 3. Keep removal.' })] });
    const { onShowTurn } = await renderSection();
    expect(await screen.findByText('Plain text')).toBeInTheDocument();
    // The line beside the eyebrow names the model, whatever shape the answer took.
    expect(screen.getByText(/^Saved with this game · .* · gpt-6-luna/u)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'turn 3' }));
    expect(onShowTurn).toHaveBeenCalledWith(3);
  });

  it('picks up a running job on arrival, and Cancel posts to the job', async () => {
    const calls = stub({ status: status({ job: { id: 'job-1', kind: 'game', game_id: 'g1' } }) });
    await renderSection();
    expect(await screen.findByText('Sent 3,700 tokens to OpenAI')).toBeInTheDocument();
    expect(screen.getByText(/Model is reading the game/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ask/u })).toBeNull();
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
    await user.click(await screen.findByRole('button', { name: '✦ Ask the AI Coach' }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('OpenAI did not accept the API key (401).')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
