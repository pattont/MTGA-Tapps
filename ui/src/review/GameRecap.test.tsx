import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { use, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiReviewStatus, AiSavedReview, GameDetail, GameShare } from '../api';
import type { ReviewData, ReviewLoss } from './reviewApi';
import { OPPONENT_NAME, PLAYER_NAME, loss, recapDetail, reviewData } from './reviewFixture';
import { withChanges } from './reviewModel';
import { ReviewPage } from './ReviewPage';

// A stand-in Share dialog: it waits for the extras like the real one and has a close button.
vi.mock('../share/ShareDialog', () => ({
  default: function FakeShareDialog({
    share,
    detail,
    onReady,
    onClose,
  }: {
    share: Promise<GameShare | null>;
    detail: GameDetail;
    onReady?: () => void;
    onClose: () => void;
  }) {
    use(share);
    useEffect(() => onReady?.(), [onReady]);
    return (
      <dialog aria-label="Share this game" open>
        Sharing {detail.game.game_id}
        <button type="button" onClick={onClose}>
          Close share
        </button>
      </dialog>
    );
  },
}));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status });
}

interface Server {
  posts: Record<string, unknown>[];
  gameReads: string[];
  /** Answers for `/api/game?id=`, in order; the last one repeats. */
  gameAnswers: Array<'ok' | 'fail' | 'hold'>;
  release: () => void;
  /** The AI Coach as the tracker answers for it; without it the tracker has none (404). */
  ai?: { status: AiReviewStatus; reviews: AiSavedReview[] };
  /** The bodies posted to the AI Coach's start route and to the note's. */
  asked: Record<string, unknown>[];
  notes: Record<string, unknown>[];
}

function stub(start: ReviewData, detail = recapDetail): Server {
  let data = start;
  const held: Array<() => void> = [];
  const server: Server = {
    posts: [],
    gameReads: [],
    gameAnswers: ['ok'],
    release: () => held.splice(0).forEach((go) => go()),
    asked: [],
    notes: [],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      if (path.startsWith('/api/game/share')) {
        return json({ game_id: 'x', player_deck_colors: 'BG', ended_turn: 3, outcome_reason: 'You conceded', cards: {}, art: { player: null, opponent: null }, facts: {} });
      }
      if (path.startsWith('/api/game?')) {
        const id = new URLSearchParams(path.split('?')[1]).get('id') ?? '';
        server.gameReads.push(id);
        const answer = server.gameAnswers.length > 1 ? server.gameAnswers.shift() : server.gameAnswers[0];
        if (answer === 'hold') await new Promise<void>((go) => held.push(go));
        if (answer === 'fail') return json({ error: 'database is locked' }, 500);
        return json(detail(id));
      }
      if (path === '/api/ai-review/status') return server.ai ? json(server.ai.status) : json({ error: 'not found' }, 404);
      if (path.startsWith('/api/ai-review?')) return json({ ready: true, reviews: server.ai?.reviews ?? [], images: {} });
      if (path === '/api/ai-review/estimate') return json(AI_ESTIMATE);
      if (path === '/api/ai-review/start' && body) {
        server.asked.push(body);
        return json(AI_JOB, 202);
      }
      if (path.startsWith('/api/ai-review/job')) return json(AI_JOB);
      if (path === '/api/game/annotation' && body) {
        server.notes.push(body);
        data = withChanges(data, { [String(body.game_id)]: { note: String(body.note) } });
        return json({ ok: true });
      }
      if (path === '/api/game/reasons' && body) {
        server.posts.push(body);
        const id = String(body.game_id);
        const current = data.loss_games.find((item) => item.game_id === id) as ReviewLoss;
        const reasons = body.on ? [...current.reasons, String(body.reason)] : current.reasons.filter((reason) => reason !== body.reason);
        data = withChanges(data, { [id]: { reasons, nothing_to_learn: false } });
        return json({ game_id: id, reasons, nothing_to_learn: false, reviewed: reasons.length > 0 });
      }
      return json(data);
    }),
  );
  return server;
}

const ROUTE = { days: 7 };

function aiStatus(overrides: Partial<AiReviewStatus> = {}): AiReviewStatus {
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

const AI_ESTIMATE = {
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
  cost: { about_usd: 0.0011, at_most_usd: 0.0029, priced: true, local: false, free_tier: false, pricing_url: null, source: 'models.dev' },
};

const AI_JOB = {
  id: 'job-1',
  kind: 'game',
  game_id: 'a1',
  state: 'running',
  step: 'reading',
  elapsed: 2,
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
};

function aiAnswer(): AiSavedReview {
  return {
    id: 7,
    kind: 'game',
    game_id: 'a1',
    question: 'Should have held the removal.',
    provider: 'openai',
    provider_label: 'OpenAI',
    local: false,
    model: 'gpt-6-luna',
    cut_level: 0,
    status: 'structured',
    reply: {
      verdict: 'The race was lost on turn 2.',
      answer: 'Yes: the removal was worth holding.',
      moments: [
        { turn: 2, title: 'Their burn', card: 'Lightning Strike', what_happened: 'They cast Lightning Strike.', assessment: 'unlucky', advice: null },
      ],
      takeaways: ['Hold removal for their two-drop.'],
      confidence: 'medium',
      limits: 'Their hand was hidden.',
    },
    text: '{}',
    scope: { total_turns: 3 },
    created_at: '2026-12-01T21:55:00',
    usage: { input_tokens: 3512, output_tokens: 1684, reasoning_tokens: 900, reported: true, cost_usd: 0.0012 },
  } as AiSavedReview;
}

const TWO = () => [
  loss('a1', { opponent_deck: 'Azorius Lifegain', note: 'Should have held the removal.', replay: { state: 'recorded', reason: null } }),
  loss('a2', { opponent_deck: 'Mono-Red Aggro', started_at: '2026-11-30T20:00:00', replay: { state: 'reconstructed', reason: null } }),
];

function card(name: string): HTMLElement {
  return screen.getByRole('article', { name }) as HTMLElement;
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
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
  window.location.hash = '';
});

describe('a loss card’s pills', () => {
  it('holds Game details, Share and the site’s Replay link, which opens in a new tab', async () => {
    stub(reviewData(TWO()));
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    const first = card('Azorius Lifegain');
    expect(within(first).getByRole('button', { name: 'Game details' })).toHaveAttribute('aria-haspopup', 'dialog');
    expect(within(first).getByRole('button', { name: 'Share' })).toHaveAttribute('aria-busy', 'false');
    expect(within(first).queryByRole('link', { name: 'Game page' })).toBeNull();
    const replay = within(first).getByRole('link', { name: 'Watch replay' });
    expect(replay).toHaveClass('replay-link', 'replay-link-recorded', 'replay-wide-only');
    expect(replay).toHaveAttribute('href', '#/replay/a1?return=%23%2Freview%3Fdays%3D7');
    expect(replay).toHaveAttribute('target', '_blank');
    expect(replay).toHaveAttribute('rel', 'noreferrer');
    // An older game's replay is rebuilt from the log: the outline and its tooltip.
    expect(within(card('Mono-Red Aggro')).getByRole('link', { name: 'Watch replay' })).toHaveClass('replay-link-reconstructed');
  });
});

describe('Game details', () => {
  it('keeps the review queue on the selected loss while viewing and annotating another BO3 game', async () => {
    const user = userEvent.setup();
    const rows = TWO();
    rows[0] = {...rows[0], game_number: 2, best_of: 3};
    const server = stub(reviewData(rows), id => {
      const detail = recapDetail(id);
      const changes = { in: [{name:'Duress', quantity:2}], out: [{name:'Opt', quantity:2}] };
      detail.match_games = ['w1','a1','w3'].map((game_id,i) => ({
        game_id, game_number:i+1, outcome: i===1?'loss':'win', total_turns:9,
        started_at:detail.game.started_at, duration_seconds:300, went_first: i === 2 ? 0 : null,
        ...(i ? { changes: i === 2 ? { in: [], out: [] } : changes, from_first: changes } : {}),
      }));
      const selected = detail.match_games.find((game) => game.game_id === id);
      if (selected) {
        detail.game = { ...detail.game, game_number: selected.game_number, outcome: id === 'a1' ? 'loss' : 'win', best_of: 3 };
      }
      return detail;
    });
    render(<ReviewPage route={ROUTE}/>);
    await screen.findByText('Azorius Lifegain');
    await user.click(within(card('Azorius Lifegain')).getByRole('button',{name:'Game details'}));
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByText('Match Win · 2–1')).toBeVisible();
    expect(dialog.getByText('Game 2 · Loss')).toBeVisible();
    expect(screen.getByRole('dialog')).toHaveClass('review-gd-loss');
    expect(dialog.getByRole('heading', { name: 'Loss to Azorius Lifegain' }).querySelector('.review-gd-result')).toHaveTextContent(/^Loss$/);
    const tabs = within(dialog.getByRole('navigation', { name: 'Games in this match' }));
    expect(tabs.getByRole('button', { name: /Game 2\s*Loss\s*Play/, pressed: true })).toBeVisible();
    expect(tabs.getByRole('button', { name: /Game 1\s*Win/ })).not.toHaveTextContent(/Play|Draw/);
    expect(dialog.queryByRole('checkbox', { name: /Compare all/ })).toBeNull();
    expect(dialog.getByText('Game 1 → 2').parentElement).toHaveTextContent('Duress');
    expect(dialog.getByText('Game 2 → 3').parentElement).toHaveTextContent('No changes');
    expect(dialog.queryByText('Game 1 → 3')).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Collapse Sideboard Decisions' }));
    expect(dialog.getByText('Game 1 → 2')).not.toBeVisible();
    await user.click(tabs.getByRole('button', { name: /Game 3\s*Win\s*Draw/ }));
    expect(await dialog.findByText('Game 3 · Win')).toBeVisible();
    expect(screen.getByRole('dialog')).toHaveClass('review-gd-win');
    expect(dialog.getByRole('heading', { name: /^Win over / }).querySelector('.review-gd-result')).toHaveTextContent(/^Win$/);
    expect(screen.getByRole('dialog').textContent).not.toContain(OPPONENT_NAME);
    const box = await dialog.findByRole('textbox',{name:'Game note'});
    await user.clear(box);
    await user.type(box, 'Good cuts');
    await user.click(dialog.getByRole('button',{name:'Save note'}));
    expect(server.notes).toEqual([{ game_id:'w3', note:'Good cuts' }]);
    await user.click(dialog.getByRole('button',{name:'Return to Game 2 review'}));
    expect(await dialog.findByText('Your Game 2 note')).toBeVisible();
    expect(screen.getByRole('dialog')).toHaveClass('review-gd-loss');
    await user.click(dialog.getByRole('button',{name:'Next loss'}));
    await screen.findByRole('dialog',{name:'Loss to Mono-Red Aggro'});
    expect(server.gameReads).toEqual(['a1','w3','a2']);
  });

  it('opens over the page from the pill, shows loading, then the recap without any player’s name', async () => {
    const server = stub(reviewData(TWO()));
    server.gameAnswers = ['hold', 'ok'];
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    const pill = within(card('Azorius Lifegain')).getByRole('button', { name: 'Game details' });
    await user.click(pill);
    const dialog = screen.getByRole('dialog', { name: 'Loss to Azorius Lifegain' });
    expect(within(dialog).getByRole('status')).toHaveTextContent('Reading the game…');
    expect(within(dialog).getByText(/Lost with/)).toHaveTextContent('Lost with Golgari Midrange · Standard Bo1 (Ranked)');
    // The card's own facts are there from the start.
    expect(within(dialog).getByText('Conceded on turn 8')).toBeInTheDocument();
    await act(async () => server.release());
    expect(await within(dialog).findByText('Kept 6 after one mulligan')).toBeInTheDocument();
    // The game page's own Timeline: one block a turn, headed by the turn.
    expect(within(dialog).getByRole('heading', { name: 'Timeline' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('heading', { name: 'Turn by turn' })).toBeNull();
    const turns = [...dialog.querySelectorAll('.review-gd-timeline .timeline-turn')] as HTMLElement[];
    expect(turns).toHaveLength(3);
    expect(turns[1].querySelector('.timeline-turn-header')).toHaveTextContent(/Turn 2/);
    expect(turns[1]).toHaveTextContent('Lightning Strike');
    // The opponent's name in a line, and the player's in the ending, are out.
    expect(turns[1]).toHaveTextContent("Opponent's");
    expect(turns[2]).toHaveTextContent('You conceded');
    const filters = within(within(dialog).getByRole('group', { name: 'Timeline filters' }));
    expect(filters.getByPlaceholderText('Search Card or Text')).toBeInTheDocument();
    expect(filters.getByRole('button', { name: 'Everyone', pressed: true })).toBeInTheDocument();
    expect(filters.getAllByRole('combobox')).toHaveLength(2);
    // Nothing in it leaves the page: card names are hover previews, replay links open a new tab.
    expect(dialog.querySelectorAll('.review-gd-timeline a[href^="#/card"]')).toHaveLength(0);
    const rowLinks = [...dialog.querySelectorAll('.review-gd-timeline a[href]')];
    expect(rowLinks.length).toBeGreaterThan(0);
    for (const link of rowLinks) {
      expect(link.getAttribute('href')).toMatch(/^#\/replay\/a1\?row=/u);
      expect(link).toHaveAttribute('target', '_blank');
    }
    expect(within(dialog).getByRole('heading', { name: 'Their cards' })).toBeInTheDocument();
    // What they cast, as pictures in the order they came, and their lands on one line.
    const cast = within(dialog).getByRole('list', { name: 'Cards they cast' });
    expect(within(cast).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Lightning StrikeCast ×2',
      'Monastery SwiftspearCast',
    ]);
    expect(within(dialog).getByText('Lands')).toBeInTheDocument();
    expect(within(dialog).queryByRole('list', { name: /revealed without being cast/u })).toBeNull();
    expect(within(dialog).getByText('Should have held the removal.')).toBeInTheDocument();
    expect(dialog.textContent).not.toContain(PLAYER_NAME);
    expect(dialog.textContent).not.toContain(OPPONENT_NAME);
    // The page behind keeps its list.
    expect(card('Mono-Red Aggro')).toBeInTheDocument();
  });

  it('shares the game banner and detailed stats without navigating away from Review', async () => {
    const server = stub(reviewData(TWO()), id => {
      const detail = recapDetail(id);
      detail.multi_account = true;
      detail.life_curve = [
        { turn_number: 1, player_life: 20, opponent_life: 20 },
        { turn_number: 2, player_life: 12, opponent_life: 20 },
        { turn_number: 2, player_life: 17, opponent_life: 20 },
        { turn_number: 3, player_life: 17, opponent_life: 19 },
      ];
      return detail;
    });
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    await user.click(within(card('Azorius Lifegain')).getByRole('button', { name: 'Game details' }));
    const modal = screen.getByRole('dialog');
    const dialog = within(modal);
    await dialog.findByRole('region', { name: 'Game metrics' });
    expect(modal.querySelector('.game-banner')).toHaveTextContent(/Golgari Midrange.*vs.*Azorius Lifegain/);
    expect(dialog.getByRole('heading', { name: /vs\. Azorius Lifegain Colors: W, U/ })).toBeVisible();
    expect(modal.querySelector('.game-banner a')).toBeNull();
    expect(modal.textContent).not.toContain(PLAYER_NAME);
    expect(dialog.getByRole('heading', { name: 'Turn Timing' })).toBeVisible();
    expect(dialog.getByRole('heading', { name: 'Draw Quality' })).toBeVisible();
    expect(dialog.getByRole('img', { name: /Life totals over 4 recorded points/ })).toBeVisible();
    const replay = dialog.getByRole('link', { name: 'Replay turn 2' });
    expect(replay).toHaveAttribute('target', '_blank');
    expect(replay.getAttribute('href')).toContain('#/replay/a1?turn=2');
    await user.click(dialog.getByRole('button', { name: /Turn 1, your life/ }));
    await user.keyboard('{ArrowRight}');
    expect(dialog.getByRole('button', { name: /Turn 2, your life 17/ })).toHaveFocus();
    expect(server.gameReads).toEqual(['a1']);
  });

  it('shows mulligans above the kept cards and switches to just the type counts for a first keep', async () => {
    stub(reviewData(TWO()), (id) => {
      const detail = recapDetail(id);
      const extra = { display_name: 'Shock', type_category: 'Instant', hand_position: 7, copy_number: 1 };
      const seven = [...detail.opening_hand, extra];
      if (id === 'a2') {
        return { ...detail, player: { ...detail.player, mulligans: 0 }, opening_hand: seven };
      }
      return {
        ...detail,
        mulligan_hands: [
          { hand_number: 1, cards: seven.map((card) => ({ ...card, bottomed: false })) },
          { hand_number: 2, cards: seven.map((card) => ({ ...card, bottomed: card === extra })) },
        ],
      };
    });
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    await user.click(within(card('Azorius Lifegain')).getByRole('button', { name: 'Game details' }));
    const dialog = within(screen.getByRole('dialog'));
    const opening = await dialog.findByRole('region', { name: 'Opening hand' });
    expect(opening).toHaveTextContent(/Hand 1 — first seven.*Mulliganed away.*Hand 2 — after mulligan 1.*Kept · bottomed 1 card/);
    expect(opening.querySelector('.mulligan-card-bottomed')).toHaveTextContent(/Shock.*bottomed/u);
    expect(within(opening).queryByRole('link')).toBeNull();
    const summary = within(opening).getByRole('list', { name: 'Kept hand by type' });
    expect(within(summary).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '6 cards', '3 Lands', '3 Creatures',
    ]);
    expect(within(opening).getByRole('list', { name: 'Kept hand' }).children).toHaveLength(6);
    await user.click(dialog.getByRole('button', { name: 'Next loss' }));
    const next = await dialog.findByRole('list', { name: 'Opening hand by type' });
    expect(next).toHaveTextContent(/7 cards.*3 Lands.*3 Creatures.*1 Instant/);
    expect(dialog.queryByText('Mulliganed away')).toBeNull();
    expect(dialog.queryByText('Kept 7')).toBeNull();
  });

  it('says so when the game cannot be read, and Try again reads it', async () => {
    const server = stub(reviewData(TWO()));
    server.gameAnswers = ['fail', 'ok'];
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    await user.click(within(card('Azorius Lifegain')).getByRole('button', { name: 'Game details' }));
    const dialog = screen.getByRole('dialog', { name: 'Loss to Azorius Lifegain' });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The game could not be read.');
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(await within(dialog).findByText('Kept 6 after one mulligan')).toBeInTheDocument();
    expect(server.gameReads).toEqual(['a1', 'a1']);
  });

  it('keeps the recap for a game with no log, and says turn by turn is not there', async () => {
    stub(reviewData(TWO()));
    vi.mocked(fetch).mockImplementation(async (url) => {
      const path = String(url);
      if (path.startsWith('/api/game/share')) return json({}, 404);
      if (path.startsWith('/api/game?')) return json({ ...recapDetail('a1'), timeline: [] });
      return json(reviewData(TWO()));
    });
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    await user.click(within(card('Azorius Lifegain')).getByRole('button', { name: 'Game details' }));
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText('The tracker kept no log for this game.')).toBeInTheDocument();
    expect(within(dialog).getByText('Kept 6 after one mulligan')).toBeInTheDocument();
  });

  it('picks a reason from the recap and the card behind shows it', async () => {
    const server = stub(reviewData(TWO()));
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    await user.click(within(card('Azorius Lifegain')).getByRole('button', { name: 'Game details' }));
    const dialog = screen.getByRole('dialog', { name: 'Loss to Azorius Lifegain' });
    await user.click(within(dialog).getByRole('button', { name: 'Misplay' }));
    expect(within(dialog).getByRole('button', { name: 'Misplay' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(server.posts).toEqual([{ game_id: 'a1', reason: 'Misplay', on: true }]));
    const behind = within(card('Azorius Lifegain')).getAllByRole('button', { name: 'Misplay', hidden: true })[0];
    expect(behind).toHaveAttribute('aria-pressed', 'true');
  });

  it('steps between losses from the header with Previous loss, Next loss and the arrow keys', async () => {
    stub(reviewData(TWO()));
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    await user.click(within(card('Azorius Lifegain')).getByRole('button', { name: 'Game details' }));
    let dialog = screen.getByRole('dialog', { name: 'Loss to Azorius Lifegain' });
    // In the header beside the title, not in the foot: it moves between games.
    const stepper = within(dialog).getByRole('group', { name: 'Step between losses' });
    expect(stepper.closest('.deck-manager-modal-heading')).not.toBeNull();
    expect(dialog.querySelector('.review-gd-foot .review-gd-step')).toBeNull();
    expect(within(stepper).getByText('Loss 1 of 2')).toBeInTheDocument();
    expect(within(stepper).getByRole('button', { name: 'Previous loss' })).toBeDisabled();
    expect(within(stepper).getByRole('button', { name: 'Next loss' })).toHaveTextContent('Next loss');
    await user.click(within(dialog).getByRole('button', { name: 'Next loss' }));
    dialog = screen.getByRole('dialog', { name: 'Loss to Mono-Red Aggro' });
    expect(within(dialog).getByText('Loss 2 of 2')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Next loss' })).toBeDisabled();
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    expect(screen.getByRole('dialog', { name: 'Loss to Azorius Lifegain' })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog', { name: 'Loss to Mono-Red Aggro' })).toBeInTheDocument();
    // Not while typing.
    const field = document.createElement('input');
    screen.getByRole('dialog').appendChild(field);
    fireEvent.keyDown(field, { key: 'ArrowLeft' });
    expect(screen.getByRole('dialog', { name: 'Loss to Mono-Red Aggro' })).toBeInTheDocument();
  });

  it('opens the game page and the replay in a new tab', async () => {
    stub(reviewData(TWO()));
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    await user.click(within(card('Azorius Lifegain')).getByRole('button', { name: 'Game details' }));
    const dialog = screen.getByRole('dialog', { name: 'Loss to Azorius Lifegain' });
    const page = within(dialog).getByRole('link', { name: 'Open game page' });
    expect(page).toHaveAttribute('href', '#/game/a1?return=%23%2Freview%3Fdays%3D7');
    expect(page).toHaveAttribute('target', '_blank');
    expect(page).toHaveAttribute('rel', 'noreferrer');
    const replay = within(dialog).getByRole('link', { name: 'Watch replay' });
    expect(replay).toHaveAttribute('target', '_blank');
    expect(replay).toHaveClass('replay-wide-only');
  });

  it('gives focus back to the pill, or to the card of the game it ended on', async () => {
    stub(reviewData(TWO()));
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    const firstPill = within(card('Azorius Lifegain')).getByRole('button', { name: 'Game details' });
    await user.click(firstPill);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close dialog' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(firstPill).toHaveFocus();

    await user.click(firstPill);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Next loss' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close dialog' }));
    await waitFor(() => expect(within(card('Mono-Red Aggro')).getByRole('button', { name: 'Game details' })).toHaveFocus());
  });
});

describe('Share from the Review page', () => {
  it('opens the Share dialog over the page, busy until it is up, and gives focus back', async () => {
    const server = stub(reviewData(TWO()));
    server.gameAnswers = ['hold', 'ok'];
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    const pill = within(card('Azorius Lifegain')).getByRole('button', { name: 'Share' });
    fireEvent.click(pill);
    expect(pill).toHaveAttribute('aria-busy', 'true');
    await act(async () => server.release());
    expect(await screen.findByRole('dialog', { name: 'Share this game' })).toHaveTextContent('Sharing a1');
    expect(pill).toHaveAttribute('aria-busy', 'false');
    // The page stays: no navigation.
    expect(window.location.hash).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Close share' }));
    expect(screen.queryByRole('dialog', { name: 'Share this game' })).toBeNull();
  });

  it('says so in plain words when the game cannot be read', async () => {
    const server = stub(reviewData(TWO()));
    server.gameAnswers = ['fail'];
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    await user.click(within(card('Azorius Lifegain')).getByRole('button', { name: 'Share' }));
    expect(await within(card('Azorius Lifegain')).findByRole('alert')).toHaveTextContent('Share could not open: the game could not be read.');
    expect(screen.queryByRole('dialog', { name: 'Share this game' })).toBeNull();
  });

  it('shares the game shown in the recap, from its foot', async () => {
    stub(reviewData(TWO()));
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    await user.click(within(card('Azorius Lifegain')).getByRole('button', { name: 'Game details' }));
    const recap = screen.getByRole('dialog', { name: 'Loss to Azorius Lifegain' });
    await within(recap).findByText('Kept 6 after one mulligan');
    const share = within(recap).getByRole('button', { name: 'Share' });
    await user.click(share);
    expect(await screen.findByRole('dialog', { name: 'Share this game' })).toHaveTextContent('Sharing a1');
    // Arrow keys belong to the Share dialog while it is on top (its tabs use them).
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog', { name: 'Loss to Azorius Lifegain' })).toBeInTheDocument();
  });
});

describe('Game details: the AI Coach', () => {
  async function open(user: ReturnType<typeof userEvent.setup>) {
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('Azorius Lifegain');
    await user.click(within(card('Azorius Lifegain')).getByRole('button', { name: 'Game details' }));
    const dialog = screen.getByRole('dialog', { name: 'Loss to Azorius Lifegain' });
    await within(dialog).findByText('Kept 6 after one mulligan');
    return dialog;
  }

  it('shows the saved answer first, with no player’s name', async () => {
    const losses = TWO();
    losses[0] = { ...losses[0], has_second_opinion: true };
    const server = stub(reviewData(losses));
    server.ai = { status: aiStatus(), reviews: [aiAnswer()] };
    const user = userEvent.setup();
    const dialog = await open(user);
    const heading = within(dialog).getByRole('heading', { level: 4, name: 'AI Coach' });
    // It comes before the game's own record.
    const hand = within(dialog).getByRole('heading', { name: 'Opening hand' });
    expect(heading.compareDocumentPosition(hand) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(dialog).getByText('The race was lost on turn 2.')).toBeInTheDocument();
    expect(within(dialog).getByText('Yes: the removal was worth holding.')).toBeInTheDocument();
    expect(within(dialog).getByText('Hold removal for their two-drop.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Ask again' })).toBeInTheDocument();
    // The full answer's replay link opens a new tab; nothing leaves the page.
    await user.click(within(dialog).getByRole('button', { name: 'Show the full answer' }));
    const replay = within(dialog.querySelector('.review-gd-coach') as HTMLElement).getByRole('link', { name: /Replay turn 2/u });
    expect(replay).toHaveAttribute('target', '_blank');
    expect(dialog.textContent).not.toContain(PLAYER_NAME);
    expect(dialog.textContent).not.toContain(OPPONENT_NAME);
  });

  it('adds a takeaway to the card’s note through the page’s own write', async () => {
    const server = stub(reviewData(TWO()));
    server.ai = { status: aiStatus(), reviews: [aiAnswer()] };
    const user = userEvent.setup();
    const dialog = await open(user);
    await user.click(within(dialog).getByRole('button', { name: /Add to my note/u }));
    await waitFor(() =>
      expect(server.notes).toEqual([
        expect.objectContaining({ game_id: 'a1', note: 'Should have held the removal.\nHold removal for their two-drop.' }),
      ]),
    );
  });

  it('keeps the card’s note private by default when asking from the dialog', async () => {
    const server = stub(reviewData(TWO()));
    server.ai = { status: aiStatus(), reviews: [] };
    const user = userEvent.setup();
    const dialog = await open(user);
    expect(within(dialog).getByRole('button', { name: 'Example questions' })).toHaveAttribute('aria-expanded', 'false');
    expect(within(dialog).getByText(/Notes private/u)).toBeVisible();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'What is sent' })).toBeEnabled());
    await user.click(within(dialog).getByRole('button', { name: '✦ Ask the AI Coach' }));
    await waitFor(() => expect(server.asked).toEqual([{ kind: 'game', game_id: 'a1', include_notes:false,bookmark_notes:false,focus_bookmarks:false }]));
    expect(await within(dialog).findByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('is left out with Game review off, and with no provider and no saved answer', async () => {
    const server = stub(reviewData(TWO()));
    server.ai = { status: aiStatus({ provider_ready: false, provider_missing: 'API key' }), reviews: [] };
    const user = userEvent.setup();
    const dialog = await open(user);
    expect(within(dialog).queryByRole('heading', { name: 'AI Coach' })).toBeNull();
    cleanup();
    const off = stub(reviewData(TWO()));
    off.ai = { status: aiStatus({ features: { game: false, sideboard: true, losses: true } }), reviews: [aiAnswer()] };
    const second = await open(user);
    expect(within(second).queryByRole('heading', { name: 'AI Coach' })).toBeNull();
  });
});

describe('Game details on a Brawl game', () => {
  it('titles the recap by the opponent commander and shows the commanders under the game’s line', async () => {
    stub(
      reviewData([
        loss('a1', {
          format_label: 'Brawl',
          opponent_deck: 'Abzan Counters',
          colors: 'WBG',
          commanders: ['Light-Paws, Emperor\'s Voice'],
          opponent_commanders: ['Tymna the Weaver', 'Thrasios, Triton Hero'],
        }),
      ]),
    );
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    const article = await screen.findByRole('article', { name: 'Light-Paws, Emperor\'s Voice vs Tymna the Weaver / Thrasios, Triton Hero' });
    await user.click(within(article).getByRole('button', { name: 'Game details' }));
    const dialog = screen.getByRole('dialog', { name: 'Loss to Tymna the Weaver / Thrasios, Triton Hero' });
    const strip = dialog.querySelector('.review-gd-head .review-cmdr') as HTMLElement;
    expect(strip).not.toBeNull();
    expect(within(strip).getByRole('link', { name: 'Thrasios, Triton Hero' })).toBeInTheDocument();
    expect(within(strip).getByText("Opponent's deck: Abzan Counters")).toBeInTheDocument();
  });
});
