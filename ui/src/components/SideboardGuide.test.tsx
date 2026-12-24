import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiReviewEstimate, AiReviewStatus, AiSideboardReview } from '../api';
import type { SideboardEvidence, SideboardPlan } from '../sideboardApi';
import { SideboardGuide } from './SideboardGuide';

const EMPTY = { wins: 0, losses: 0 };

function evidence(overrides: Partial<SideboardEvidence> = {}): SideboardEvidence {
  return {
    opponent_deck: 'Azorius Lifegain',
    group: null,
    names: ['Azorius Lifegain'],
    plan_group: 'Lifegain',
    deck: 'Golgari Midrange',
    deck_id: 'arena-1',
    decks: [
      { deck_name: 'Golgari Midrange', games: 5, bo3_games: 4, last_played: '2026-06-02' },
      { deck_name: 'Mono-Red', games: 2, bo3_games: 0, last_played: '2026-06-01' },
    ],
    decklist: {
      main: [
        { name: 'Forest', quantity: 22, type: 'Land', arena_id: 1, mana_cost: null, mana_value: 0 },
        { name: 'Cut Down', quantity: 4, type: 'Instant', arena_id: 2, mana_cost: '{B}', mana_value: 1 },
        { name: 'Requiting Hex', quantity: 34, type: 'Instant', arena_id: 4, mana_cost: '{B}', mana_value: 1 },
      ],
      sideboard: [{ name: 'Duress', quantity: 3, type: 'Sorcery', arena_id: 5, mana_cost: '{B}', mana_value: 1 }],
      main_count: 60,
      digest: 'abc',
    },
    record: {
      game1: { play: { wins: 1, losses: 0 }, draw: EMPTY, all: { wins: 1, losses: 0 } },
      post: { play: EMPTY, draw: { wins: 0, losses: 1 }, all: { wins: 0, losses: 1 } },
      game2: { wins: 0, losses: 1 },
      game3: EMPTY,
      matches: { wins: 0, losses: 1 },
    },
    matches: [
      {
        match_id: 'm1',
        date: '2026-06-02T01:00:00',
        result: 'loss',
        games: [
          { number: 1, outcome: 'win', on_play: true, in: [], out: [] },
          {
            number: 2,
            outcome: 'loss',
            on_play: false,
            in: [{ name: 'Duress', quantity: 2 }],
            out: [{ name: 'Cut Down', quantity: 2 }],
          },
        ],
      },
    ],
    swaps: [
      { name: 'Duress', direction: 'in', type: 'Sorcery', mana_cost: '{B}', copies: 2, games: 1, wins: 0, losses: 1 },
      { name: 'Cut Down', direction: 'out', type: 'Instant', mana_cost: '{B}', copies: 2, games: 1, wins: 0, losses: 1 },
    ],
    bo3_matches: 1,
    post_games: 1,
    left_out: 1,
    ...overrides,
  };
}

function savedPlan(overrides: Partial<SideboardPlan> = {}): SideboardPlan {
  return {
    own_deck: 'Golgari Midrange',
    own_deck_id: 'arena-1',
    opponent: 'Lifegain',
    opponent_kind: 'group',
    side: 'any',
    note: 'Discard first.',
    base_main_count: 60,
    decklist_digest: 'abc',
    created_at: '2026-06-03T00:00:00+00:00',
    updated_at: '2026-06-03T00:00:00+00:00',
    cards_in: [{ name: 'Duress', quantity: 2, arena_id: null }],
    cards_out: [{ name: 'Cut Down', quantity: 2, arena_id: null }],
    ...overrides,
  };
}

interface AiServer {
  pause?: string;
  status: AiReviewStatus;
  reviews: AiSideboardReview[];
  /** What the next list read gives (after a job finished). */
  after?: AiSideboardReview[];
  started: Record<string, unknown>[];
}

interface Server {
  evidence: SideboardEvidence | 'html404' | 'missing';
  plans: { ready: boolean; plans: SideboardPlan[] } | 'fail';
  post?: (path: string, body: Record<string, unknown>) => Response;
  /** The AI Coach's routes; absent = a tracker without them (404). */
  ai?: AiServer;
}

let server: Server;
const fetchMock = vi.fn();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
  server = { evidence: evidence(), plans: { ready: true, plans: [] } };
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://localhost');
    if (url.pathname.startsWith('/api/ai-review')) return aiRoute(url, init);
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      return server.post ? server.post(url.pathname, body) : json({ error: 'no' }, 500);
    }
    if (url.pathname === '/api/matchup/sideboard') {
      if (server.evidence === 'html404') return new Response('<!DOCTYPE html><title>404</title>', { status: 404 });
      if (server.evidence === 'missing') return new Response('No recorded games', { status: 404 });
      const deck = url.searchParams.get('deck');
      return json({ ...server.evidence, deck });
    }
    if (url.pathname === '/api/sideboard-plans') {
      if (server.plans === 'fail') return new Response('<!DOCTYPE html>', { status: 404 });
      return json(server.plans);
    }
    return new Response('', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function aiStatus(features: Partial<Record<string, boolean>> = {}): AiReviewStatus {
  return {
    enabled: true,
    features: { game: true, sideboard: true, losses: true, ...features },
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
}

const ESTIMATE: AiReviewEstimate = {
  input_tokens: 2500,
  input_chars: 9500,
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
  evidence: { bo3_matches: 1, post_games: 1, games: 2, cards_seen: 22 },
  plan_group: 'Lifegain',
  cost: { about_usd: 0.001, at_most_usd: null, priced: true, local: false, free_tier: false, pricing_url: null, source: null },
};

function suggestion(overrides: Partial<AiSideboardReview> = {}): AiSideboardReview {
  return {
    id: 7,
    kind: 'sideboard',
    game_id: null,
    own_deck: 'Golgari Midrange',
    opponent: 'Lifegain',
    question: null,
    provider: 'openai',
    provider_label: 'OpenAI',
    local: false,
    model: 'gpt-6-luna',
    cut_level: 0,
    status: 'structured',
    reply: {
      summary: 'They gain life with cheap creatures. Trade card draw for removal.',
      in: [{ card: 'Duress', count: 3, why: 'Takes their removal.' }],
      out: [{ card: 'Cut Down', count: 3, why: 'Few targets.' }],
      in_total: 3,
      out_total: 3,
      on_play_vs_draw: null,
      watch_for: [{ card: 'Lightning Helix', why: 'Keep life above 3.' }],
      // The model's own say: never shown as the confidence line.
      confidence: 'high',
      dropped: ['1 Fatal Push, which is not in your sideboard'],
    },
    text: '{}',
    scope: { plan_group: 'Lifegain', decklist_digest: 'abc', bo3_matches: 1, post_games: 1, games: 2, cards_seen: 22 },
    created_at: '2026-12-01T21:52:00',
    usage: { input_tokens: 2600, output_tokens: 500, reasoning_tokens: 0, reported: true, cost_usd: 0.0012 },
    stale: false,
    ...overrides,
  };
}

function aiRoute(url: URL, init?: RequestInit): Response {
  const ai = server.ai;
  if (!ai) return new Response('', { status: 404 });
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  if (url.pathname === '/api/ai-review/status') return json(ai.status);
  if (url.pathname === '/api/ai-review') {
    if (!ai.status.features.sideboard) return json({ error: 'off' }, 403);
    return json({ ready: true, reviews: ai.reviews, images: {} });
  }
  if (url.pathname === '/api/ai-review/estimate') return json({ ...ESTIMATE, spending_pause: ai.pause });
  if (url.pathname === '/api/ai-review/start') {
    ai.started.push(body);
    return json({ id: 'job-1', kind: 'sideboard', state: 'running', step: 'sending', elapsed: 0, tokens_sent: 2500, chars_received: 0, provider: 'openai', provider_label: 'OpenAI', model: 'gpt-6-luna', local: false, error: null, error_code: null, error_hint: null, review: null, game_id: null }, 202);
  }
  if (url.pathname === '/api/ai-review/job') {
    if (ai.after) ai.reviews = ai.after;
    return json({ id: 'job-1', kind: 'sideboard', state: 'done', step: 'done', elapsed: 3, tokens_sent: 2500, chars_received: 900, provider: 'openai', provider_label: 'OpenAI', model: 'gpt-6-luna', local: false, error: null, error_code: null, error_hint: null, review: null, game_id: null });
  }
  return new Response('', { status: 404 });
}

function open(props: Partial<Parameters<typeof SideboardGuide>[0]> = {}) {
  const onDeckChange = vi.fn();
  render(
    <SideboardGuide opponentDeck="Azorius Lifegain" group={false} filters={{}} onDeckChange={onDeckChange} {...props} />,
  );
  return onDeckChange;
}

describe('SideboardGuide', () => {
  it('picks the deck with the most Bo3 games and offers the last match as a start', async () => {
    open();
    expect(await screen.findByText('No plan for Golgari Midrange against Azorius Lifegain yet.')).toBeTruthy();
    expect(screen.getByText('Last match you brought in 2 Duress and took out 2 Cut Down.')).toBeTruthy();
    expect(screen.getByText('1 match in Best-of-3 · 1 game after sideboarding')).toBeTruthy();
    expect(screen.getByText('Plan for every Lifegain deck')).toBeTruthy();
    expect(screen.getByText(/1 unfinished match left out/)).toBeTruthy();
    expect((screen.getByLabelText('Your deck') as HTMLSelectElement).value).toBe('Golgari Midrange');
    // The second evidence read asks for the picked deck.
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('deck=Golgari+Midrange'))).toBe(true);
  });

  it('notes matches counted from where they stopped', async () => {
    server.evidence = evidence({ inferred_matches: 2, left_out: 0 });
    open();
    expect(await screen.findByText(/2 matches are counted from where they stopped/)).toBeTruthy();
    expect(screen.queryByText(/unfinished/)).toBeNull();
  });

  it('writes the deck filter when the picker changes', async () => {
    const onDeckChange = open();
    fireEvent.change(await screen.findByLabelText('Your deck'), { target: { value: 'Mono-Red' } });
    expect(onDeckChange).toHaveBeenCalledWith('Mono-Red');
  });

  it('shows a saved plan with made counts and the list check', async () => {
    server.plans = {
      ready: true,
      plans: [savedPlan({ cards_in: [{ name: 'Duress', quantity: 2 }, { name: 'Thoughtseize', quantity: 1 }] })],
    };
    open({ group: true, opponentDeck: 'Lifegain' });
    expect(await screen.findByText('Discard first.')).toBeTruthy();
    expect(screen.getAllByText('made 1 of 1')).toHaveLength(2);
    expect(screen.getByText('never')).toBeTruthy();
    expect(screen.getByText('Not in your sideboard now')).toBeTruthy();
    expect(screen.queryByText('Plan for every Lifegain deck')).toBeNull();
    const ledger = screen.getByRole('table', { name: /What you boarded/ });
    expect(within(ledger).getAllByText('✓ In plan')).toHaveLength(2);
  });

  it('summarizes matching AI swaps once and leaves the exact saved note in the editor', async () => {
    const note = 'Suggested by AI, 12/23/26. Play — in 2 Duress. Out 1 Cut Down, 1 Emrakul, the Exigent Doom. '
      + 'Draw — in 2 Duress. Out 1 Emrakul, the Exigent Doom, 1 Cut Down. '
      + 'Only one match was recorded. Keep removal for their threats. Hold Duress until turn two. '
      + 'Watch for: Sunfall; Teferi, Hero of Dominaria.\n\nYour earlier note: My reminder.';
    server.plans = { ready: true, plans: [savedPlan({
      note, cards_out: [{ name: 'Cut Down', quantity: 1 }, { name: 'Emrakul, the Exigent Doom', quantity: 1 }],
    })] };
    open();
    expect(await screen.findByText('Same swaps on play and draw')).toBeTruthy();
    expect(screen.queryByText(/Out 1 Cut Down/)).toBeNull();
    expect(screen.getByText('Keep removal for their threats.').closest('li')).toBeTruthy();
    expect(screen.getByText('Teferi, Hero of Dominaria')).toBeTruthy();
    expect(screen.getByText('My reminder.')).toBeTruthy();
    expect(screen.getByText('Only one match was recorded.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show less', expanded: true }));
    expect(screen.queryByText(/Only one match/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all', expanded: false }));
    expect(screen.getByText('Only one match was recorded.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit plan' }));
    expect(screen.getByPlaceholderText(/A note for between games/)).toHaveValue(note);
  });

  it('keeps play and draw alternatives distinct when just the quantities differ', async () => {
    const note = 'Suggested by AI, 7. 12. 26. Play — in 2 Duress. Out 2 Cut Down. Draw — in 1 Duress. Out 1 Cut Down.';
    server.plans = { ready: true, plans: [savedPlan({ note })] };
    open();
    const plan = within(await screen.findByRole('region', { name: 'Your plan' }));
    expect(plan.getByText('7. 12. 26')).toBeTruthy();
    expect(plan.getByText('Play').parentElement).toHaveTextContent('Use the swaps above');
    const draw = within(plan.getByText('Draw').parentElement!);
    expect(draw.getByText('+1 Duress')).toBeTruthy();
    expect(draw.getByText('−1 Cut Down')).toBeTruthy();
    expect(plan.queryByText('Same swaps on play and draw')).toBeNull();
  });

  it('omits the repeated deck size only when the displayed total agrees', async () => {
    const note = 'Suggested by AI, 12/23/26. Next time against this control group, use a 60-card configuration and prioritize cheap spells. '
      + 'Use a 61-card list and keep the extra land.';
    server.plans = { ready: true, plans: [savedPlan({ note })] };
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Show less' }));
    expect(screen.getByText('Prioritize cheap spells.')).toBeTruthy();
    expect(screen.getByText('Use a 61-card list and keep the extra land.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(screen.getByText(/Next time against this control group/)).toBeTruthy();
  });

  it('keeps the suggested swaps visible when the saved cards were edited', async () => {
    const note = 'Suggested by AI, 12/23/26. Play — in 1 Duress. Out 1 Cut Down. Draw — in 1 Duress. Out 1 Cut Down.';
    server.plans = { ready: true, plans: [savedPlan({ note })] };
    open();
    expect(await screen.findByText('+1 Duress')).toBeTruthy();
    expect(screen.queryByText('Same swaps on play and draw')).toBeNull();
  });

  it('saves the edited plan as JSON', async () => {
    let posted: Record<string, unknown> | null = null;
    server.post = (path, body) => {
      posted = body;
      expect(path).toBe('/api/sideboard-plans');
      return json({ ready: true, plan: savedPlan({ note: 'Bring Duress.', cards_out: [] }) });
    };
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Start from your last match' }));
    fireEvent.click(screen.getByRole('button', { name: 'One more Duress' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Cut Down' }));
    fireEvent.change(screen.getByPlaceholderText(/A note for between games/), { target: { value: 'Bring Duress.' } });
    expect(screen.getByText('60 +3 −0 = 63 cards')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    expect(await screen.findByText('Bring Duress.')).toBeTruthy();
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    expect((call?.[1]?.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(posted).toMatchObject({
      deck: 'Golgari Midrange',
      deck_id: 'arena-1',
      opponent: 'Lifegain',
      kind: 'group',
      side: 'any',
      note: 'Bring Duress.',
      base_main_count: 60,
      decklist_digest: 'abc',
      cards_in: [{ name: 'Duress', quantity: 3 }],
      cards_out: [],
    });
  });

  it('cancels a draft and starts empty', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Start empty' }));
    expect(screen.getByText('editing')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Duress/ }));
    expect(screen.getByText('60 +1 −0 = 61 cards')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('not saved')).toBeTruthy();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('removes a plan after a confirmation', async () => {
    server.plans = { ready: true, plans: [savedPlan()] };
    server.post = (path, body) => {
      expect(path).toBe('/api/sideboard-plans/remove');
      expect(body).toEqual({ deck: 'Golgari Midrange', opponent: 'Lifegain', kind: 'group', side: 'any' });
      return json({ removed: true });
    };
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit plan' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove plan' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('No plan for Golgari Midrange against Azorius Lifegain yet.')).toBeTruthy();
  });

  it.each([
    [409, 'This database has no sideboard plans yet. Open the tracker once, then try again.'],
    [403, 'Use the local dashboard to save sideboard plans.'],
  ])('shows the %s message', async (status, message) => {
    server.post = () => json({ error: message }, status);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Start empty' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
    expect((await screen.findByRole('alert')).textContent).toBe(message);
  });

  it('says to open the tracker without the plan table', async () => {
    server.plans = { ready: false, plans: [] };
    open();
    expect(await screen.findByText('Open the tracker once to save plans here.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start empty' })).toBeNull();
  });

  it('treats a missing plan endpoint as not ready', async () => {
    server.plans = 'fail';
    open();
    expect(await screen.findByText('Open the tracker once to save plans here.')).toBeTruthy();
  });

  it('replaces the record and ledger with one line without Bo3 games', async () => {
    server.evidence = evidence({
      bo3_matches: 0,
      post_games: 0,
      left_out: 0,
      matches: [],
      swaps: [],
    });
    open();
    expect(await screen.findByText('No Best-of-3 games with Golgari Midrange against this deck in view.')).toBeTruthy();
    expect(screen.queryByText('What you boarded')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start from your last match' })).toBeNull();
  });

  it('says when no game came after sideboarding yet', async () => {
    server.evidence = evidence({ post_games: 0, swaps: [], matches: [] });
    server.plans = { ready: true, plans: [savedPlan()] };
    open();
    expect(await screen.findByText(/No games after sideboarding yet/)).toBeTruthy();
    expect(screen.queryByText(/made/)).toBeNull();
  });

  it('says when no decklist was recorded', async () => {
    server.evidence = evidence({ decklist: { main: [], sideboard: [], main_count: 0, digest: null } });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Start empty' }));
    expect(screen.getByText(/No decklist recorded for Golgari Midrange yet/)).toBeTruthy();
  });

  it('adds a swap from the ledger to a new draft', async () => {
    open();
    const ledger = await screen.findByRole('table', { name: /What you boarded/ });
    fireEvent.click(within(ledger).getAllByRole('button', { name: '+ Add' })[0]);
    await waitFor(() => expect(screen.getByText('editing')).toBeTruthy());
  });

  it('shows the older tracker and no-games states', async () => {
    server.evidence = 'html404';
    const { unmount } = render(
      <SideboardGuide opponentDeck="Azorius Lifegain" group={false} filters={{}} onDeckChange={vi.fn()} />,
    );
    expect(await screen.findByText(/This tracker has no Sideboard guide yet/)).toBeTruthy();
    unmount();
    server.evidence = 'missing';
    open();
    expect(await screen.findByText('No constructed games against Azorius Lifegain in view.')).toBeTruthy();
  });

  describe('the AI suggestion', () => {
    it('shows matching play, draw and common swaps once and keeps the advice for both sides', async () => {
      const base = { ...suggestion().reply!, dropped: [] };
      const reply = {
        ...base,
        on_play: { ...base, summary: 'Take the lead.' },
        on_draw: { ...base, summary: 'Hold up mana.' },
      };
      server.ai = { status: aiStatus(), reviews: [suggestion({ reply })], started: [] };
      open();
      await screen.findByText('Same swaps on play and draw');
      expect(screen.queryByRole('button', { name: 'Common plan' })).toBeNull();
      expect(screen.getByText(/Play — Take the lead.*Draw — Hold up mana/u)).toBeVisible();
      expect(screen.getAllByText('Takes their removal.')).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Use as my plan' })).toBeEnabled();
      expect(server.ai.started).toHaveLength(0);
    });

    it('pauses suggestions at the monthly limit', async () => {
      server.ai = { status: aiStatus(), reviews: [], started: [], pause: 'Hosted AI paused.' };
      open();
      expect(await screen.findByRole('link', { name: 'Manage AI spending' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '✦ Suggest a plan' })).toBeDisabled();
    });

    it('offers it with its cost before the click, and starts it for this deck and opponent', async () => {
      server.ai = { status: aiStatus(), reviews: [], after: [suggestion()], started: [] };
      open();
      const button = await screen.findByRole('button', { name: '✦ Suggest a plan' });
      expect(await screen.findByText('OpenAI · gpt-6-luna · ≈2,500 tokens')).toBeTruthy();
      expect(screen.getByText('About 0.1¢')).toBeTruthy();
      expect(screen.queryByLabelText('Include saved plan note')).toBeNull();
      fireEvent.click(button);
      expect(await screen.findByText('Use as my plan')).toBeTruthy();
      expect(server.ai.started).toEqual([{ include_notes:false,kind: 'sideboard', deck: 'Golgari Midrange', opponent_deck: 'Azorius Lifegain' }]);
      // A suggestion is never saved as a plan on its own.
      expect(fetchMock.mock.calls.some(([url, init]) => String(url) === '/api/sideboard-plans' && init?.method === 'POST')).toBe(false);
    });

    it('keeps note sharing opt-in, re-estimates and resets it when the saved note changes', async () => {
      server.ai = { status: aiStatus(), reviews: [], started: [] };
      server.plans = { ready: true, plans: [savedPlan()] };
      server.post = () => json({ ready: true, plan: savedPlan({ note: 'Different reminder.' }) });
      open();
      const checkbox = await screen.findByLabelText('Include saved plan note');
      expect(checkbox).not.toBeChecked();
      fireEvent.click(checkbox);
      expect(checkbox).toBeChecked();
      expect(screen.getByRole('button', { name: 'What is sent' })).toBeDisabled();
      await waitFor(() => expect(screen.getByRole('button', { name: 'What is sent' })).toBeEnabled());
      const lastEstimate = () => fetchMock.mock.calls.filter(([url]) => url === '/api/ai-review/estimate').at(-1);
      expect(JSON.parse(String(lastEstimate()?.[1]?.body)).include_notes).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'Edit plan' }));
      fireEvent.change(screen.getByPlaceholderText(/A note for between games/), { target: { value: 'Different reminder.' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save plan' }));
      expect(await screen.findByLabelText('Include saved plan note')).not.toBeChecked();
      await waitFor(() => expect(JSON.parse(String(lastEstimate()?.[1]?.body)).include_notes).toBe(false));
      expect(server.ai.started).toEqual([]);
    });

    it('is absent with the feature off, and with AI off', async () => {
      server.ai = { status: aiStatus({ sideboard: false }), reviews: [suggestion()], started: [] };
      const { unmount } = render(
        <SideboardGuide opponentDeck="Azorius Lifegain" group={false} filters={{}} onDeckChange={vi.fn()} />,
      );
      expect(await screen.findByRole('button', { name: 'Start empty' })).toBeTruthy();
      await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/ai-review/status')).toBe(true));
      expect(screen.queryByRole('button', { name: /Suggest/ })).toBeNull();
      expect(screen.queryByText('Suggested plan')).toBeNull();
      unmount();
      server.ai = { status: { ...aiStatus({ game: false, sideboard: false, losses: false }), enabled: false }, reviews: [], started: [] };
      open();
      expect(await screen.findByRole('button', { name: 'Start empty' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Suggest/ })).toBeNull();
    });

    it('uses it as the plan with one post, and shows the saved plan', async () => {
      server.ai = { status: aiStatus(), reviews: [suggestion({reply:{...suggestion().reply!,dropped:[]}})], started: [] };
      const posts: Record<string, unknown>[] = [];
      server.post = (path, body) => {
        expect(path).toBe('/api/sideboard-plans');
        posts.push(body);
        return json({
          ready: true,
          plan: savedPlan({
            note: String(body.note),
            cards_in: [{ name: 'Duress', quantity: 3, arena_id: 5 }],
            cards_out: [{ name: 'Cut Down', quantity: 3, arena_id: 2 }],
          }),
        });
      };
      open();
      await screen.findByText('About 0.1¢');
      const estimates = () => fetchMock.mock.calls.filter(([url]) => url === '/api/ai-review/estimate').length;
      const beforeSave = estimates();
      fireEvent.click(await screen.findByRole('button', { name: 'Use as my plan' }));
      expect(await screen.findByText('✓ This is your plan')).toBeTruthy();
      await waitFor(() => expect(estimates()).toBe(beforeSave + 1));
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatchObject({
        deck: 'Golgari Midrange',
        deck_id: 'arena-1',
        opponent: 'Lifegain',
        kind: 'group',
        side: 'any',
        decklist_digest: 'abc',
        cards_in: [{ name: 'Duress', quantity: 3, arena_id: 5 }],
        cards_out: [{ name: 'Cut Down', quantity: 3, arena_id: 2 }],
      });
      expect(String(posts[0].note)).toMatch(/^Suggested by AI, /u);
      // The plan card now shows the saved plan.
      const plan = screen.getByRole('region', { name: 'Your plan' });
      expect(within(plan).getByText(/^saved /u)).toBeTruthy();
      expect(within(plan).getByText(/^Suggested by AI/u)).toBeTruthy();
    });

    it('opens the editor with its lines on Edit first', async () => {
      server.ai = { status: aiStatus(), reviews: [suggestion()], started: [] };
      open();
      fireEvent.click(await screen.findByRole('button', { name: 'Edit first' }));
      expect(screen.getByText('editing')).toBeTruthy();
      expect(screen.getByText('60 +3 −3 = 60 cards')).toBeTruthy();
      expect((screen.getByPlaceholderText(/A note for between games/) as HTMLTextAreaElement).value).toMatch(/^Suggested by AI/u);
    });

    it('takes its confidence line from the evidence, not from the model', async () => {
      server.ai = { status: aiStatus(), reviews: [suggestion()], started: [] };
      open();
      const card = await screen.findByRole('region', { name: 'Suggested plan' });
      expect(within(card).getByText('1 match with this deck, 2 games against them, 22 cards of theirs seen')).toBeTruthy();
      expect(within(card).queryByText(/High confidence/)).toBeNull();
      expect(within(card).getByRole('button',{name:'Use as my plan'})).toBeDisabled();
      expect(within(card).getByRole('button',{name:'Edit first'})).toBeEnabled();
      expect(within(card).getByText(/Left out of this suggestion: 1 Fatal Push/)).toBeTruthy();
      expect(within(card).getByText('60 cards after swaps')).toBeTruthy();
    });

    it('says so when the list changed after the suggestion', async () => {
      server.ai = { status: aiStatus(), reviews: [suggestion({ stale: true })], started: [] };
      open();
      expect(await screen.findByText('Your list changed after this was suggested. Ask again for a plan that fits it.')).toBeTruthy();
    });

    it('links to Settings without a provider', async () => {
      server.ai = {
        status: { ...aiStatus(), provider_ready: false, provider_missing: 'API key' },
        reviews: [],
        started: [],
      };
      open();
      const link = await screen.findByRole('link', { name: '✦ Suggest a plan' });
      expect(link.getAttribute('href')).toBe('#/settings?section=settings-ai-group');
      expect(screen.getByText(/No API key is set yet/)).toBeTruthy();
    });
  });
});
