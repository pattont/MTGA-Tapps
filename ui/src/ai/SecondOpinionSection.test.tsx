import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiReviewEstimate, AiReviewJob, AiReviewStatus, AiSavedReview, GameDetail, GameTimelineRow } from '../api';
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
  sibling?: GameDetail;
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
    if (path === '/api/game?id=game-1' && options.sibling) return json(options.sibling);
    if (path === '/api/ai-review/status') return json(options.status ?? status());
    if (path.startsWith('/api/ai-review?')) return json({ ready: true, reviews: options.reviews ?? [], images: {} });
    if (path === '/api/ai-review/estimate') return json(options.estimate ?? estimate());
    if (path.startsWith('/api/ai-review/job')) return json(options.job ?? job());
    if (path === '/api/ai-review/cancel') return json({ cancelled: true });
    if (path === '/api/ai-review/preview') return json({ text: 'Preview of the selected log' });
    if (path === '/api/ai-review/start') return json(job(), { status: 202 });
    return json({});
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

async function readyPreview() {
  const button = await screen.findByRole('button', { name: 'What is sent' });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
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
    render(
      <SecondOpinionSection
        detail={DETAIL}
        note={note}
        returnHash="#/game/g1"
        onAvailable={onAvailable}
        onShowTurn={onShowTurn}
      />,
    );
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

  it('offers editable example questions under the AI Coach heading', async () => {
    stub();
    const { onAvailable } = await renderSection();
    const heading = await screen.findByRole('heading', { level: 4, name: 'AI Coach' });
    expect(heading).toHaveClass('coach-eyebrow');
    expect(heading.closest('#game-second-opinion')).not.toBeNull();
    // No section of its own: the page's section holds it.
    expect(document.querySelector('section.dashboard-section')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Question for AI Coach' })).toHaveValue('');
    expect(screen.queryByRole('group', { name: 'Example questions' })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Example questions' }));
    expect(screen.getByRole('group', { name: 'Example questions' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '✦ Ask the AI Coach' })).toBeEnabled());
    expect(onAvailable).toHaveBeenLastCalledWith(true);
  });

  it('fills the question without sending and clears the selected example when edited', async () => {
    const calls = stub();
    await renderSection();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Example questions' }));
    const example = await screen.findByRole('button', { name: 'Biggest mistake' });
    const box = screen.getByRole('textbox', { name: 'Question for AI Coach' });
    await user.click(example);
    expect(example).toHaveAttribute('aria-pressed', 'true');
    expect(box).toHaveDisplayValue(/turn.*cards I had seen up to that point.*Ignore later draws and reveals/);
    await user.type(box, ' What about turn 4?');
    expect(example).toHaveAttribute('aria-pressed', 'false');
    expect(calls.some((call) => call.path.endsWith('/start'))).toBe(false);
  });

  it('pauses game reviews at the monthly limit', async () => {
    stub({ estimate: estimate({ spending_pause: 'Hosted AI paused.' }) });
    await renderSection();
    expect(await screen.findByRole('link', { name: 'Manage AI spending' })).toHaveAttribute(
      'href',
      '#/settings?section=settings-ai-group',
    );
    expect(screen.getByRole('button', { name: '✦ Ask the AI Coach' })).toBeDisabled();
  });

  it('shows the cost of a reasoning model before the click', async () => {
    stub();
    await renderSection();
    expect(await screen.findByText(/about 0\.1¢, at most 0\.3¢/iu)).toBeInTheDocument();
    expect(screen.getByText(/≈3,700 tokens · OpenAI \(gpt-6-luna\)/u)).toBeInTheDocument();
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
    expect(await screen.findByText('Local provider · no hosted fee tracked')).toBeInTheDocument();
  });

  it('keeps the question separate and binds preview and start to the estimate', async () => {
    const calls = stub({ estimate: estimate({ estimate_id: 'quoted' }) });
    const note = noteOf('Private annotation');
    await renderSection({ note });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Example questions' }));
    await user.click(await screen.findByRole('button', { name: 'Opening hand' }));
    expect(screen.getByRole('button', { name: '✦ Ask the AI Coach' })).toBeDisabled();
    const preview = await readyPreview();
    await user.click(preview);
    const request = {
      kind: 'game',
      game_id: 'g1',
      include_notes: false,
      focus_bookmarks: false,
      bookmark_notes: false,
      question:
        'Should I have kept this hand or taken a mulligan? Use only what I could see when I had to decide. If I needed to put cards on the bottom, which ones?',
      estimate_id: 'quoted',
    };
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/preview'))?.body).toEqual(request));
    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    await user.click(screen.getByRole('button', { name: '✦ Ask the AI Coach' }));
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/start'))?.body).toEqual(request));
    expect(note.save).toHaveBeenCalled();
    expect(note.note).toBe('Private annotation');
  });

  it('bounds a custom question independently of a long saved note', async () => {
    stub();
    await renderSection({ note: noteOf('a'.repeat(3000)) });
    const field = await screen.findByRole('textbox', { name: 'Question for AI Coach' });
    expect(field).toHaveValue('');
    expect(field).toHaveAttribute('maxlength', '600');
  });

  it('requires bookmark focus before sending bookmark text and keeps reasons separate', async () => {
    const calls = stub();
    await renderSection();
    const user = userEvent.setup();
    await user.click(await screen.findByText('Review options'));
    const bookmarks = within(screen.getByRole('group', { name: 'Replay bookmarks' }));
    await user.click(bookmarks.getByRole('button', { name: 'Turns only' }));
    await readyPreview();
    expect(calls.filter((c) => c.path.endsWith('/estimate')).at(-1)?.body).toMatchObject({
      focus_bookmarks: true,
      bookmark_notes: false,
      include_notes: false,
    });
    await user.click(bookmarks.getByRole('button', { name: 'Turns + notes' }));
    await readyPreview();
    expect(calls.filter((c) => c.path.endsWith('/estimate')).at(-1)?.body).toMatchObject({
      focus_bookmarks: true,
      bookmark_notes: true,
      include_notes: false,
    });
    await user.click(bookmarks.getByRole('button', { name: 'Off' }));
    await user.click(screen.getByRole('button', { name: 'Share' }));
    await readyPreview();
    expect(calls.filter((c) => c.path.endsWith('/estimate')).at(-1)?.body).toMatchObject({
      focus_bookmarks: false,
      bookmark_notes: false,
      include_notes: true,
    });
  });

  it('blocks previews and starts after a failed save', async () => {
    const calls = stub();
    await renderSection({ note: noteOf('Draft', { save: vi.fn(async () => false) }) });
    const user = userEvent.setup();
    await user.click(await readyPreview());
    expect(await screen.findByText(/Save the note before continuing/u)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    await readyPreview();
    await user.click(screen.getByRole('button', { name: '✦ Ask the AI Coach' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Save the note');
    expect(calls.some((c) => /preview|start/u.test(c.path))).toBe(false);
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
    expect(screen.getByText('The hand was hidden.')).not.toBeVisible();
    expect(screen.queryByRole('link', { name: '▶ Replay turn 3' })).toBeNull();
    const user = userEvent.setup();
    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide the full answer' })).toHaveAttribute('aria-expanded', 'true');
    expect(window.localStorage.getItem(FULL_ANSWER_STORAGE_KEY)).toBe('open');
    await user.click(screen.getByText('Review notes'));
    expect(screen.getByText('The hand was hidden.')).toBeVisible();
    expect(screen.getByRole('link', { name: '▶ Replay turn 3' })).toBeInTheDocument();
  });

  it('explains a filtered moment once and hides the empty views even when previously expanded', async () => {
    window.localStorage.setItem(FULL_ANSWER_STORAGE_KEY, 'open');
    const reason = 'Stock Up has no matching event on turn 6';
    const limits = 'We cannot tell whether Stock Up would have found an answer.';
    const reply = {
      ...review().reply!,
      moments: [],
      takeaways: ['First tip', 'Second tip'],
      limits,
      dropped: [reason, reason],
    };
    stub({ reviews: [review({ reply }), review({ id: 6 })] });
    await renderSection();
    const notes = await screen.findByText('Review notes');
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
    expect(
      screen.queryByText(/full answer|no turning moments|0 moments|not a ruling|what it could not see/iu),
    ).toBeNull();
    expect(screen.getByText('Second tip')).toBeVisible();
    expect(screen.getByText(reason)).not.toBeVisible();
    const user = userEvent.setup();
    await user.click(notes);
    expect(screen.getByText(limits)).toBeVisible();
    expect(screen.getByText(reason)).toBeVisible();
    await user.click(screen.getByText('Earlier answers (1)'));
    await user.click(document.querySelector<HTMLButtonElement>('.so-earlier button')!);
    expect(screen.getByText('The hand was hidden.')).not.toBeVisible();
    expect(screen.getByRole('button', { name: 'Key moments' })).toBeVisible();
  });

  it('skips empty review notes and keeps the answer when no moments are supplied', async () => {
    const reply = review().reply!;
    stub({ reviews: [review({ reply: { ...reply, moments: [], limits: reply.answer } })] });
    await renderSection();
    expect(await screen.findByText(reply.verdict)).toBeVisible();
    expect(screen.queryByText('Review notes')).toBeNull();
    expect(screen.queryByText('Show the full answer')).toBeNull();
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
    await user.click(screen.getByText('Review notes'));
    expect(screen.getByText('The hand was hidden.')).toBeVisible();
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

describe('best-of-three coaching', () => {
  async function renderMatch(overrides: Partial<AiReviewEstimate> = {}) {
    const { bo3Match } = await import('../share/pdf/testGames');
    const series = bo3Match();
    const game = series.games[1].detail;
    const calls = stub({
      status: status({ features: { game: true, match: true, losses: true, sideboard: true } }),
      estimate: estimate({
        estimate_id: 'full',
        match: {
          game_ids: series.rows.map((g) => g.game_id),
          history: true,
          plan_group: 'Control',
          games: 1,
          bo3_matches: 1,
        },
        input_tokens: 20156,
        cost: { ...estimate().cost, about_usd: 0.0032156, at_most_usd: 0.0100156 },
        alternative: estimate({
          estimate_id: 'short',
          cut_level: 1,
          cut_text: 'Key replay events and sideboard rules only',
          input_tokens: 9467,
          cost: { ...estimate().cost, about_usd: 0.0021467 },
        }),
        ...overrides,
      }),
    });
    const detail = { ...game, opponent: { ...game.opponent, matchup_name: 'Control' }, match_games: series.rows };
    render(<SecondOpinionSection detail={detail} note={noteOf()} returnHash="#/review" onShowTurn={vi.fn()} />);
    if ('alternative' in overrides && !overrides.alternative) await screen.findByText(/Restart the tracker/u);
    else await readyPreview();
    return calls;
  }

  it('shows both prices and binds preview and send to the selected log without reloading', async () => {
    const user = userEvent.setup();
    const calls = await renderMatch();
    expect(screen.getByRole('button', { name: /Full log.*0.32¢/u })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/at most 1.01¢/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sideboarding' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'What is sent' }));
    await screen.findByText('Preview of the selected log');
    expect(calls.find((c) => c.path.endsWith('/preview'))?.body).toMatchObject({
      short_log: false,
      estimate_id: 'full',
    });
    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    await user.click(screen.getByRole('button', { name: /Shorter log.*0.21¢/u }));
    expect(screen.getByText(/Key replay events and sideboard rules only/u)).toBeInTheDocument();
    expect(screen.queryByText(/To fit the request/u)).toBeNull();
    expect(calls.filter((c) => c.path.endsWith('/estimate'))).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'What is sent' }));
    await screen.findByText('Preview of the selected log');
    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    await user.click(screen.getByRole('button', { name: /Review entire match/u }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/start'))).toBe(true));
    const selected = { short_log: true, estimate_id: 'short', kind: 'match' };
    expect(calls.filter((c) => c.path.endsWith('/preview')).at(-1)?.body).toMatchObject(selected);
    expect(calls.find((c) => c.path.endsWith('/start'))?.body).toMatchObject(selected);
  });

  it('keeps local context limits and lets the user choose a shorter log and expand details', async () => {
    const user = userEvent.setup();
    await renderMatch({ local: true, fits: false, context_tokens: 16384 });
    const send = screen.getByRole('button', { name: /Review entire match/u });
    expect(send).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Choose Shorter log');
    await user.click(screen.getByRole('button', { name: /Shorter log/u }));
    expect(send).toBeEnabled();
    await user.click(screen.getByText('Review options'));
    expect(screen.getByText(/1 completed match including this one/u)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Example questions' }));
    await user.click(screen.getByRole('button', { name: 'Sideboarding' }));
    expect(screen.getByRole('textbox')).toHaveDisplayValue(/bring in and cut/u);
    expect(send).toBeDisabled();
  });

  it('keeps the selected log and both controls in place while updating sharing choices', async () => {
    const user = userEvent.setup();
    const calls = await renderMatch();
    const full = screen.getByRole('button', { name: /Full log/u });
    const short = screen.getByRole('button', { name: /Shorter log/u });
    await user.click(short);
    await user.click(screen.getByText('Review options'));
    await user.click(screen.getByRole('button', { name: 'Share' }));
    expect(short).toHaveAttribute('aria-pressed', 'true');
    expect(full).toBeEnabled();
    expect(screen.getByRole('button', { name: 'What is sent' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Review entire match/u })).toBeDisabled();
    await readyPreview();
    expect(calls.filter((c) => c.path.endsWith('/estimate')).at(-1)?.body).toMatchObject({
      kind: 'match',
      history: true,
      include_notes: true,
      focus_bookmarks: false,
      bookmark_notes: false,
    });
    expect(full).toBeVisible();
    expect(short).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByText('Review options'));
    expect(screen.getByText(/Sharing notes and reasons/u)).toBeVisible();
    expect(calls.some((c) => c.path.endsWith('/start'))).toBe(false);
  });

  it('holds both choices disabled on a tracker without log selection during and after refresh', async () => {
    const user = userEvent.setup();
    await renderMatch({ alternative: undefined, cut_level: 1 });
    const full = screen.getByRole('button', { name: 'Full log' });
    const short = screen.getByRole('button', { name: 'Shorter log' });
    await user.click(screen.getByText('Review options'));
    await user.click(screen.getByRole('button', { name: 'Share' }));
    expect(full).toBeDisabled();
    expect(short).toBeDisabled();
    expect(screen.getByText(/Restart the tracker/u)).toBeVisible();
    expect(screen.getByRole('button', { name: /Review entire match/u })).toBeDisabled();
  });

  it('opens the exact highlighted decision from a folded written review without sending', async () => {
    const user = userEvent.setup();
    const saved = review();
    const moment = saved.reply!.moments[0];
    saved.reply!.moments = [
      { ...moment, highlight: true },
      { ...moment, highlight: true, assessment: 'mistake', title: 'Spend the last mana' },
      { ...moment, title: 'Second attack', assessment: 'unclear' },
    ];
    window.localStorage.setItem(VIEW_STORAGE_KEY, 'written');
    const calls = stub({ reviews: [saved] });
    await renderSection();
    const mistake = await screen.findByRole('button', { name: /Biggest mistake.*Turn 3.*Spend the last mana/u });
    expect(screen.getByText('Elves on three')).toBeVisible();
    expect(screen.queryByRole('button', { name: /T3 · Elves/u })).toBeNull();
    expect(screen.getByRole('button', { name: /T3 · Second attack/u })).toBeVisible();
    await user.click(mistake);
    expect(screen.getByRole('button', { name: 'Key moments' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('article')[1]).toHaveFocus();
    await user.click(screen.getByRole('button', { name: /Best decision/u }));
    expect(screen.getAllByRole('article')[0]).toHaveFocus();
    expect(calls.some((c) => c.path.endsWith('/start'))).toBe(false);
  });

  it('marks only side-specific swap advice with Play and Draw badges', async () => {
    const { bo3Match } = await import('../share/pdf/testGames');
    const detail = bo3Match().games[0].detail;
    detail.opponent.matchup_group = 'Control';
    detail.player.deck_name = 'Tempo';
    const saved = review({ kind: 'match', game_id: 'game-1', scope: { plan_group: 'Control' } });
    const swaps = {
      summary: '', in_total: 1, out_total: 1, on_play_vs_draw: null, watch_for: [], confidence: null,
      in: [{ card: 'Negate', count: 1, why: 'Stop the sweeper.' }],
      out: [{ card: 'Opt', count: 1, why: 'Keep mana open.' }],
    };
    saved.reply!.plan = {
      ...swaps, in: [], out: [], in_total: 0, out_total: 0,
      on_play: { ...swaps, summary: 'Lead with a threat.' },
      on_draw: { ...swaps, summary: 'Wait a turn.', in: [{ card: 'Negate', count: 1, why: 'Protect your board.' }] },
    };
    stub({ status: status({ features: { game: true, match: true, losses: true, sideboard: true } }), reviews: [saved] });
    render(<SecondOpinionSection detail={detail} note={noteOf()} returnHash="#/review" onShowTurn={vi.fn()} />);
    await userEvent.click(await screen.findByText('Why these swaps?'));
    for (const text of ['Lead with a threat.', 'Stop the sweeper.']) {
      expect(screen.getByText(text).previousElementSibling).toHaveClass('badge-play');
    }
    for (const text of ['Wait a turn.', 'Protect your board.']) {
      expect(screen.getByText(text).previousElementSibling).toHaveClass('badge-drawside');
    }
    expect(screen.getByText('Keep mana open.')).toBeVisible();
    expect(screen.queryByText(/^(Play|Draw) — /u)).toBeNull();
  });

  it('jumps to a ranked decision across games without inferring a mistake', async () => {
    const { bo3Match } = await import('../share/pdf/testGames');
    const series = bo3Match();
    const saved = review({ kind: 'match', game_id: 'game-1' });
    const moment = saved.reply!.moments[0];
    saved.reply!.moments = [
      { ...moment, game: 1, highlight: true },
      { ...moment, game: 1, turn: 1, title: 'Keep seven' },
      { ...moment, game: 2, title: 'Wait for a land', assessment: 'unlucky' },
    ];
    const calls = stub({
      status: status({ features: { game: true, match: true, losses: true, sideboard: true } }),
      reviews: [saved],
      sibling: series.games[0].detail,
    });
    render(<SecondOpinionSection detail={series.games[1].detail} note={noteOf()} returnHash="#/review" onShowTurn={vi.fn()} />);
    const best = await screen.findByRole('button', { name: /Best decision.*Game 1 · Turn 3/u });
    expect(screen.queryByText('Biggest mistake')).toBeNull();
    await userEvent.click(best);
    expect(screen.getByRole('tab', { name: /Game 1/u })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('article')[1]).toHaveFocus();
    expect(calls.some((c) => c.path.endsWith('/start'))).toBe(false);
  });

  it('shows an unchanged Game 3 list relative to Game 2 and avoids unrelated opener evidence', async () => {
    const { bo3Match } = await import('../share/pdf/testGames');
    const series = bo3Match();
    const detail = series.games[2].detail;
    detail.timeline = [row(1, 1, 'cast', 'You cast [Opt]')];
    series.rows[2].from_first = { in: [{ name: 'Negate', quantity: 2 }], out: [{ name: 'Opt', quantity: 2 }] };
    series.rows[2].changes = { in: [], out: [] };
    const saved = review({ kind: 'match', game_id: 'game-1' });
    saved.reply!.moments = [
      { ...saved.reply!.moments[0], card: null, game: 3, turn: 1, title: 'Keep seven', opener: true },
    ];
    saved.reply!.boarding = [{
      game: 3, assessment: 'Keep the same configuration.', keep: true, summary: '',
      in: [], out: [], in_total: 0, out_total: 0, on_play_vs_draw: null, watch_for: [], confidence: null,
    }];
    stub({ status: status({ features: { game: true, match: true, losses: true, sideboard: true } }), reviews: [saved] });
    render(<SecondOpinionSection detail={detail} note={noteOf()} returnHash="#/review" onShowTurn={vi.fn()} />);
    expect(await screen.findByText('Your changes from Game 2')).toBeVisible();
    expect(screen.getByText('No changes')).toBeVisible();
    expect(screen.getByText('Coach agrees with your list for Game 3')).toBeVisible();
    expect(screen.queryByText(/No swaps verified|Coach’s alternative|View evidence/u)).toBeNull();
  });

  it('groups saved decisions and evidence by game without changing the current timeline or sending', async () => {
    const { bo3Match } = await import('../share/pdf/testGames');
    const series = bo3Match();
    const detail = series.games[1].detail;
    const first = series.games[0].detail;
    first.opponent.display_name = 'SecretName';
    first.timeline = [
      row(30, 2, 'reveal', 'SecretName revealed [Opt]'),
      row(40, 3, 'cast', 'SecretName cast [Opt]'),
    ];
    detail.timeline = [row(60, 3, 'cast', 'You cast [Llanowar Elves]')];
    series.rows[1].from_first = { in: [{ name: 'Negate', quantity: 2 }], out: [{ name: 'Opt', quantity: 2 }] };
    const saved = review({ kind: 'match', game_id: 'game-1' });
    const moment = saved.reply!.moments[0];
    saved.reply!.moments = [
      { ...moment, game: 1, card: 'Opt', title: 'Cast Opt', row_id: 40,
        prior_row_id: 30, prior_turn: 2, observations: ['[Opt] hand→stack'] },
      { ...moment, game: 2, row_id: 60 },
    ];
    saved.reply!.boarding = [
      {
        game: 2,
        assessment: 'This was worth doing.',
        summary: '',
        in: [],
        out: [],
        in_total: 0,
        out_total: 0,
        on_play_vs_draw: null,
        watch_for: [],
        confidence: null,
      },
    ];
    const user = userEvent.setup();
    const onShowTurn = vi.fn();
    const calls = stub({
      status: status({ features: { game: true, match: true, losses: true, sideboard: true } }),
      reviews: [saved],
      sibling: first,
    });
    render(<SecondOpinionSection detail={detail} note={noteOf()} returnHash="#/review" onShowTurn={onShowTurn} />);
    const second = await screen.findByRole('tab', { name: /Game 2/u });
    expect(second).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Elves on three')).toBeVisible();
    expect(screen.getByText('This was worth doing.')).toBeVisible();
    expect(screen.getByText(/No swaps verified/u)).toBeVisible();
    expect(screen.getByText('In · 2')).toBeVisible();
    expect(screen.queryByText(/Coach’s alternative/u)).toBeNull();
    expect(screen.queryByText('Cast Opt')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Show in timeline/u }));
    expect(onShowTurn).toHaveBeenCalledWith(3);
    await user.click(second);
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: /Game 1/u })).toHaveFocus();
    expect(screen.queryByText('Elves on three')).toBeNull();
    expect(screen.queryByText('This was worth doing.')).toBeNull();
    await user.click(await screen.findByText('View evidence · 3 events'));
    expect(screen.getByText('Before the decision · Turn 2')).toBeVisible();
    expect(screen.getByText(/Opponent revealed/u)).toBeVisible();
    expect(screen.getByText('Opt hand → stack')).toBeVisible();
    expect(screen.getByText(/Opponent cast/u)).toBeVisible();
    expect(screen.queryByText(/SecretName/u)).toBeNull();
    expect(screen.getByRole('link', { name: /Game 1 timeline/u }).getAttribute('href')).toContain(
      'game-1?return=%23%2Freview&focus=game-timeline&turn=3',
    );
    expect(screen.getByRole('link', { name: /Replay turn 3/u }).getAttribute('href')).toContain('game-1?row=40');
    await user.click(screen.getByRole('tab', { name: /Game 3/u }));
    expect(screen.getByText(/No key decisions highlighted/u)).toBeVisible();
    await user.keyboard('{Home}');
    expect(screen.getByText('Cast Opt')).toBeVisible();
    expect(calls.filter((c) => c.path.startsWith('/api/game?'))).toHaveLength(1);
    expect(calls.some((c) => c.path.endsWith('/start'))).toBe(false);
  });

  it('starts on the entire match, reads earlier answers and prices either scope without sending', async () => {
    const { bo3Match } = await import('../share/pdf/testGames');
    const series = bo3Match();
    const detail = series.games[1].detail;
    const user = userEvent.setup();
    const calls = stub({
      status: status({ features: { game: true, match: true, losses: true, sideboard: true } }),
      estimate: estimate({ estimate_id: 'quoted' }),
    });
    render(
      <SecondOpinionSection
        detail={{ ...detail, match_games: series.rows }}
        note={noteOf()}
        returnHash="#/review"
        onShowTurn={vi.fn()}
      />,
    );
    expect(await screen.findByRole('button', { name: 'Entire match' })).toHaveAttribute('aria-pressed', 'true');
    const latest = () => calls.filter((c) => c.path.endsWith('/estimate')).at(-1)?.body;
    await waitFor(() =>
      expect(latest()).toMatchObject({ kind: 'match', game_id: 'game-1', history: true, include_notes: false }),
    );
    expect(calls.some((c) => c.path.includes('?kind=match&game_id=game-1'))).toBe(true);
    await user.click(screen.getByRole('button', { name: 'This game' }));
    expect(screen.getByRole('button', { name: 'Example questions' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('group', { name: 'Example questions' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Match log' })).toBeNull();
    await waitFor(() => expect(latest()).toMatchObject({ kind: 'game', game_id: 'game-2' }));
    expect(calls.some((c) => c.path.endsWith('/start'))).toBe(false);
  });
});
