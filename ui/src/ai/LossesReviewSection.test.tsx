import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiLossGame, AiLossesReview, AiReviewEstimate, AiReviewJob, AiReviewStatus } from '../api';
import { LossesReviewSection } from './LossesReviewSection';

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status: 200, ...init });
}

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
    input_tokens: 1810,
    input_chars: 6900,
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
    losses: { n: 10, losses_sent: 10, losses_total: 12, games: 20, wins: 8 },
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

function lossGame(gameId: string, opponent: string): AiLossGame {
  return {
    game_id: gameId,
    started_at: '2026-11-23T20:00:00',
    format_label: 'Standard Best-of-1 (Ranked)',
    opponent_deck: opponent,
    colors: 'WG',
    went_first: true,
    mulligans: 0,
    total_turns: 12,
    outcome_reason: 'You conceded',
    player_life: 18,
    opponent_life: 20,
    lands_seen: 5,
    total_cards_seen: 16,
    expected_lands_seen: 6.1,
    flags: [],
    note: '',
    tags: [],
  };
}

const GAMES = { g1: lossGame('g1', 'Esper Control'), g2: lossGame('g2', 'Boros Tokens'), g3: lossGame('g3', 'Dimir Control') };

function saved(overrides: Partial<AiLossesReview> = {}): AiLossesReview {
  return {
    id: 4,
    kind: 'losses',
    game_id: null,
    own_deck: 'Test Deck',
    opponent: null,
    question: null,
    provider: 'openai',
    provider_label: 'OpenAI',
    local: false,
    model: 'gpt-6-luna',
    cut_level: 0,
    status: 'structured',
    reply: {
      summary: 'Control decks outlast you.',
      patterns: [
        {
          title: 'Full life, no way through',
          games: ['A', 'C'],
          explanation: 'You conceded at high life.',
          kind: 'matchup',
          advice: 'Keep a threat back.',
        },
        { title: 'Wide boards', games: ['B'], explanation: 'Their boards grew.', kind: 'play', advice: null },
      ],
      luck_note: 'Lands were close to the rate.',
      next_steps: ['Watch game A in the replay.'],
      confidence: 'medium',
    },
    text: '{}',
    scope: { n: 5, game_ids: ['g1', 'g2', 'g3'], losses_sent: 3, losses_total: 12 },
    created_at: '2026-12-01T21:52:00',
    usage: { input_tokens: 1800, output_tokens: 600, reasoning_tokens: 0, reported: true, cost_usd: 0.0011 },
    ...overrides,
  };
}

function job(overrides: Partial<AiReviewJob> = {}): AiReviewJob {
  return {
    id: 'job-9',
    kind: 'losses',
    game_id: null,
    deck: 'Test Deck',
    opponent: null,
    state: 'running',
    step: 'reading',
    elapsed: 3,
    tokens_sent: 1810,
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
  pause?: string;
  status?: AiReviewStatus;
  reviews?: AiLossesReview[];
  lossCount?: number;
  games?: Record<string, AiLossGame>;
}

function stub(options: Stub = {}) {
  const calls: { path: string; body: Record<string, unknown> | null }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      calls.push({ path, body });
      if (path === '/api/ai-review/status') return json(options.status ?? status());
      if (path.startsWith('/api/ai-review?')) {
        return json({
          ready: true,
          reviews: options.reviews ?? [],
          loss_count: options.lossCount ?? 12,
          record: { games: 20, wins: 8, losses: options.lossCount ?? 12 },
          loss_games: options.games ?? GAMES,
        });
      }
      if (path === '/api/ai-review/estimate') return json({ ...estimate(), spending_pause: options.pause });
      if (path === '/api/ai-review/start') return json(job(), { status: 202 });
      if (path.startsWith('/api/ai-review/job')) return json(job());
      return json({});
    }),
  );
  return calls;
}

async function renderSection(props: Partial<Parameters<typeof LossesReviewSection>[0]> = {}) {
  await act(async () => {
    render(<LossesReviewSection deck="Test Deck" id="deck-losses-review" {...props} />);
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AI Coach on your losses', () => {
  it('is absent while Losses review (or all AI) is off', async () => {
    const calls = stub({ status: status({ features: { game: true, sideboard: true, losses: false } }) });
    await renderSection();
    expect(screen.queryByRole('heading', { name: 'AI Coach' })).not.toBeInTheDocument();
    expect(calls.map((call) => call.path)).toEqual(['/api/ai-review/status']);
  });

  it('is absent with fewer than 3 losses', async () => {
    stub({ lossCount: 2 });
    await renderSection();
    expect(screen.queryByRole('heading', { name: 'AI Coach' })).not.toBeInTheDocument();
  });

  it('offers only 5, 10 and 20 losses and shows the cost before the click', async () => {
    const calls = stub();
    await renderSection();
    const select = await screen.findByRole('combobox', { name: 'How many losses' });
    expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Last 5 losses',
      'Last 10 losses',
      'Last 20 losses',
    ]);
    expect(await screen.findByText('About 0.1¢, at most 0.3¢.')).toBeInTheDocument();
    expect(screen.getByText(/10 loss summaries and win statistics .*1,810 tokens/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview data' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Analyze losses' })).toBeEnabled();
    await act(async () => {
      fireEvent.change(select, { target: { value: '20' } });
    });
    expect(calls.filter((call) => call.path === '/api/ai-review/estimate').at(-1)?.body).toEqual({
      include_notes:false,filters:{},kind: 'losses',
      deck: 'Test Deck',
      n: 20,
    });
  });

  it('links to Settings → AI when no provider is set up', async () => {
    stub({ status: status({ provider_ready: false, provider_missing: 'API key' }) });
    await renderSection();
    expect(await screen.findByRole('link', { name: 'Set up in Settings → AI' })).toHaveAttribute(
      'href',
      '#/settings?section=settings-ai-group',
    );
    expect(screen.queryByRole('button', { name: 'Analyze losses' })).not.toBeInTheDocument();
  });

  it('shows a saved answer, its actual cost, and lights up a pattern’s losses on hover', async () => {
    stub({ reviews: [saved()] });
    await renderSection();
    expect(await screen.findByText('Control decks outlast you.')).toBeInTheDocument();
    expect(screen.getByText(/cost about 0\.1¢ \(OpenAI counted 1,800 tokens in, 600 out\)/u)).toBeInTheDocument();
    expect(screen.getByText(/The 3 newest of 12 losses, as short summaries\./u)).toBeInTheDocument();
    expect(screen.getByText('Key findings')).toBeInTheDocument();
    expect(screen.getByText('What to try next')).toBeInTheDocument();
    expect(screen.getByText('Games reviewed (3)').closest('details')).not.toHaveAttribute('open');
    await userEvent.click(screen.getByText('Games reviewed (3)'));
    const chip = (letter: string) => document.querySelector(`.lr-chip[data-letter="${letter}"]`) as HTMLElement;
    expect(chip('A')).toHaveAttribute('href', '#/game/g1');
    // The first pattern is lit when the answer opens.
    expect(chip('A')).toHaveClass('lr-chip-hot');
    expect(chip('B')).toHaveClass('lr-chip-dim');
    await userEvent.hover(screen.getByText('Wide boards'));
    expect(chip('B')).toHaveClass('lr-chip-hot');
    expect(chip('A')).toHaveClass('lr-chip-dim');
    expect(chip('C')).toHaveClass('lr-chip-dim');
    // The saved review read 5: the select starts there.
    expect(screen.getByRole('combobox', { name: 'How many losses' })).toHaveValue('5');
  });

  it('names the opponent commander on a Brawl loss card, still a link to its game', async () => {
    const brawl = { ...lossGame('g1', 'Abzan Counters'), format_label: 'Brawl', commanders: ['Teysa Karlov'], opponent_commanders: ['Tymna the Weaver', 'Thrasios, Triton Hero'] };
    stub({ reviews: [saved()], games: { ...GAMES, g1: brawl } });
    await renderSection();
    await screen.findByText('Control decks outlast you.');
    const chip = document.querySelector('.lr-chip[data-letter="A"]') as HTMLElement;
    expect(chip).toHaveAttribute('href', '#/game/g1');
    expect(chip.querySelector('.lr-chip-opp')).toHaveTextContent('Tymna the Weaver / Thrasios, Triton Hero');
    expect(chip).toHaveAttribute('title', expect.stringContaining('(commander), deck Abzan Counters'));
    // A card without commanders still names the deck.
    expect(document.querySelector('.lr-chip[data-letter="B"] .lr-chip-opp')).toHaveTextContent('Boros Tokens');
  });

  it('keeps the saved answer when more reviews are paused', async () => {
    stub({ reviews: [saved()], pause: 'Hosted AI paused.' });
    await renderSection();
    expect(await screen.findByRole('link', { name: 'Manage AI spending' })).toBeInTheDocument();
    expect(screen.getByText('Control decks outlast you.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Analyze again' })).toBeDisabled();
  });

  it('the matchup variant sends its opponent deck', async () => {
    const calls = stub();
    await renderSection({ group: 'Lifegain', id: 'matchup-losses-review' });
    expect(await screen.findByText('AI Coach on your losses to Lifegain')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Against' })).not.toBeInTheDocument();
    expect(calls.find((call) => call.path.startsWith('/api/ai-review?'))?.path).toBe(
      '/api/ai-review?kind=losses&deck=Test+Deck&group=Lifegain',
    );
    await userEvent.click(await screen.findByRole('button', { name: '✦ Ask the AI Coach' }));
    expect(calls.find((call) => call.path === '/api/ai-review/start')?.body).toEqual({
      include_notes:false,filters:{},kind: 'losses',
      deck: 'Test Deck',
      n: 10,
      group: 'Lifegain',
    });
    expect(await screen.findByText(/Model is reading your losses/u)).toBeInTheDocument();
  });

  it('the deck page narrows to one opponent deck', async () => {
    const calls = stub();
    await renderSection({ opponentOptions: [{ kind: 'group', value: 'Lifegain', losses: 4 }] });
    const against = await screen.findByRole('combobox', { name: 'Against' });
    await act(async () => {
      fireEvent.change(against, { target: { value: 'group:Lifegain' } });
    });
    expect(screen.getByRole('heading', { name: 'AI Coach' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Against' })).toHaveValue('group:Lifegain');
    expect(calls.filter((call) => call.path === '/api/ai-review/estimate').at(-1)?.body).toEqual({
      include_notes:false,filters:{},kind: 'losses',
      deck: 'Test Deck',
      n: 10,
      group: 'Lifegain',
    });
  });
});
