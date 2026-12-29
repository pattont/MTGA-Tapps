import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameDetail } from '../api';
import { GameDetailPage } from '../components/GameDetailPage';
import { GameReasons } from './GameReasons';
import { OPTIONS, WIN_OPTIONS } from './reviewFixture';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status });
}

const WITH_SUGGESTION = OPTIONS.map((option) => ({ ...option, suggested: option.label === 'Mana screw' }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GameReasons', () => {
  it('saves a reason on one click and shows the tracker suggestion unpicked', async () => {
    const posts: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        posts.push(JSON.parse(String(init?.body)));
        return json({ game_id: 'g1', reasons: ['Misplay'], nothing_to_learn: false, reviewed: true });
      }),
    );
    const user = userEvent.setup();
    render(<GameReasons bestOf={3} gameId="g1" nothingToLearn={false} options={WITH_SUGGESTION} reasons={[]} />);
    const screw = screen.getByRole('button', { name: /^Mana screw/ });
    expect(screw).toHaveAttribute('aria-pressed', 'false');
    expect(screw).toHaveTextContent('tracker saw this');
    expect(screw).toHaveClass('review-chip-screw');
    // Sideboarding on a best-of-three game; a hidden own reason is not offered.
    expect(screen.getByRole('button', { name: 'Sideboarding' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Roper' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Misplay' }));
    expect(screen.getByRole('button', { name: 'Misplay' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(posts).toEqual([{ game_id: 'g1', reason: 'Misplay', on: true }]);
  });

  it('puts a refused pick back and says so', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'Sideboarding is for best-of-three games.' }, 400)));
    const user = userEvent.setup();
    render(<GameReasons bestOf={3} gameId="g1" nothingToLearn={false} options={OPTIONS} reasons={['Tilted']} />);
    await user.click(screen.getByRole('button', { name: 'Sideboarding' }));
    expect(await screen.findByText('Sideboarding was not saved and was put back. Sideboarding is for best-of-three games.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sideboarding' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Tilted' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('marks Nothing to learn', async () => {
    const posts: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        posts.push(JSON.parse(String(init?.body)));
        return json({ game_id: 'g1', reasons: [], nothing_to_learn: true, reviewed: true });
      }),
    );
    const user = userEvent.setup();
    render(<GameReasons bestOf={1} gameId="g1" nothingToLearn={false} options={OPTIONS} reasons={[]} />);
    await user.click(screen.getByRole('button', { name: 'Nothing to learn' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Nothing to learn' })).toHaveAttribute('aria-pressed', 'true'));
    expect(posts).toEqual([{ game_id: 'g1', nothing_to_learn: true }]);
  });
});

describe('Game Detail: Notes & Reasons', () => {
  function detail(outcome: string, review: Partial<GameDetail>): GameDetail {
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
        outcome,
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
      turn_timing: { player: timing, opponent: timing },
      turns: [],
      cards_played: [],
      opponent_cards: [],
      timeline: [],
      life_curve: [],
      ...review,
    } as GameDetail;
  }

  const REVIEW = { reasons: ['Bad keep'], reason_options: OPTIONS, nothing_to_learn: false };

  async function open(body: GameDetail) {
    vi.stubGlobal('fetch', vi.fn(async () => json(body)));
    render(<GameDetailPage gameId="g1" />);
    return screen.findByRole('heading', { name: 'Notes & Reasons' });
  }

  it('offers the reasons on a loss beside the note, with a link to edit them', async () => {
    await open(detail('loss', REVIEW));
    expect(screen.getByText('What decided it?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bad keep' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('Kept a two-lander.');
    expect(screen.queryByRole('textbox', { name: 'Tags' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Edit reasons' })).toHaveAttribute(
      'href',
      '#/settings?section=settings-review-reasons',
    );
  });

  it('puts the AI Coach first and Review under it, in one section before the Timeline', async () => {
    const body = detail('loss', REVIEW);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const path = String(url);
        if (path.startsWith('/api/ai-review/status')) {
          return json({
            enabled: true,
            features: { game: true, sideboard: true, losses: true },
            provider: 'openai',
            provider_label: 'OpenAI',
            model: null,
            local: false,
            provider_ready: false,
            provider_missing: 'API key',
            context_tokens: 4096,
            timeout_seconds: 600,
            job: null,
          });
        }
        if (path.startsWith('/api/ai-review')) return json({ ready: true, reviews: [], images: {} });
        return json(body);
      }),
    );
    render(<GameDetailPage gameId="g1" />);

    const heading = await screen.findByRole('heading', { level: 3, name: 'AI Coach and Review' });
    const section = heading.closest('section');
    expect(section).toHaveAttribute('id', 'game-notes');
    const coach = screen.getByRole('heading', { level: 4, name: 'AI Coach' });
    const take = screen.getByRole('heading', { level: 4, name: 'Review' });
    expect(section).toContainElement(coach);
    expect(section).toContainElement(take);
    expect(coach.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(take.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    // The AI's read first, then your own, with the note as the only text box.
    const note = screen.getByRole('textbox', { name: 'Note' });
    expect(coach.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(take.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note).toHaveAttribute('placeholder', 'What do you think happened? Your note stays private unless you share it in Review options.');
    expect(within(section!).getAllByRole('textbox')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Save Notes' })).toBeNull();
    // Nothing of it is left at the top of the page, and the Timeline follows.
    expect(document.querySelectorAll('#game-second-opinion')).toHaveLength(1);
    const timeline = screen.getByRole('heading', { name: 'Timeline' });
    expect(take.compareDocumentPosition(timeline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows Notes & Reasons without a Review subheading when the AI Coach is hidden', async () => {
    await open(detail('loss', REVIEW));
    expect(screen.queryByRole('heading', { level: 4, name: 'Review' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'AI Coach' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Note' })).not.toHaveAttribute(
      'placeholder',
      expect.stringContaining('AI Coach'),
    );
  });

  it('draws Nothing to learn in the loss red, with a check once it is marked', async () => {
    await open(detail('loss', { ...REVIEW, reasons: [], nothing_to_learn: true }));
    const marked = screen.getByRole('button', { name: 'Nothing to learn' });
    expect(marked).toHaveAttribute('aria-pressed', 'true');
    expect(marked).toHaveClass('review-chip-nothing', 'review-chip-on');
    expect(marked.querySelector('.review-chip-check')).not.toBeNull();
  });

  it('keeps Nothing to learn red, without a check, before it is marked', async () => {
    await open(detail('loss', REVIEW));
    const button = screen.getByRole('button', { name: 'Nothing to learn' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(button).toHaveClass('review-chip-nothing');
    expect(button).not.toHaveClass('review-chip-on');
    expect(button.querySelector('.review-chip-check')).toBeNull();
  });

  it('offers a win its own reasons, and adds an own reason on the wins side', async () => {
    const posts: unknown[] = [];
    const body = detail('win', { reasons: [], reason_options: WIN_OPTIONS.map((option) => ({ ...option, suggested: false })), nothing_to_learn: false });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (!init?.body) return json(body);
        const sent = JSON.parse(String(init.body)) as Record<string, unknown>;
        posts.push(sent);
        if (String(url) === '/api/review/reasons') {
          const reason = { label: 'Read their hand', own: true, hidden: false, bo3_only: false };
          return json({ reason, created: true, reasons: [...WIN_OPTIONS, reason] });
        }
        return json({ game_id: 'g1', reasons: [sent.reason], nothing_to_learn: false, reviewed: true });
      }),
    );
    const user = userEvent.setup();
    render(<GameDetailPage gameId="g1" />);
    await screen.findByRole('heading', { name: 'Notes & Reasons' });
    expect(screen.getByText('What decided it?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Played well' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Misplay' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Nothing to learn' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add win reason' }));
    expect(screen.getByText('Available for wins only.')).toBeInTheDocument();
    await user.type(screen.getByRole('combobox'), 'Read their hand{Enter}');
    await waitFor(() =>
      expect(posts).toEqual([
        { label: 'Read their hand', side: 'win' },
        { game_id: 'g1', reason: 'Read their hand', on: true },
      ]),
    );
  });

  it('shows no reasons on a draw, nor from a database without them', async () => {
    await open(detail('draw', REVIEW));
    expect(screen.queryByText('What decided it?')).toBeNull();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
    await open(detail('loss', {}));
    expect(screen.queryByText('What decided it?')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Note' })).toBeInTheDocument();
  });
});
