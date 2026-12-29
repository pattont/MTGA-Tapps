import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewData, ReviewLoss } from './reviewApi';
import { loss, recapDetail, reviewData, win, winData } from './reviewFixture';
import { withChanges } from './reviewModel';
import { ReviewPage } from './ReviewPage';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status });
}

/** A server holding the losses' and the wins' payloads; reason writes change the one holding the game. */
function stub(losses: ReviewData, wins: ReviewData) {
  const sides = { losses, wins };
  const gets: string[] = [];
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.startsWith('/api/game/share')) return json({}, 404);
      if (path.startsWith('/api/game?')) {
        const detail = recapDetail(new URLSearchParams(path.split('?')[1]).get('id') ?? '');
        detail.game.outcome = 'win';
        return json(detail);
      }
      if (!init?.body) {
        gets.push(path);
        return json(path.includes('result=win') ? sides.wins : sides.losses);
      }
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      posts.push({ path, body });
      if (path === '/api/game/reasons') {
        const ids = (body.game_ids as string[] | undefined) ?? [String(body.game_id)];
        const change: Record<string, { reasons?: string[]; nothing_to_learn?: boolean }> = {};
        for (const id of ids) {
          const current = sides.wins.loss_games.find((item) => item.game_id === id) as ReviewLoss;
          change[id] =
            'reason' in body
              ? { reasons: body.on ? [...current.reasons, String(body.reason)] : [], nothing_to_learn: false }
              : { nothing_to_learn: Boolean(body.nothing_to_learn) };
        }
        sides.wins = withChanges(sides.wins, change);
        return json({ game_id: ids[0], reasons: [], nothing_to_learn: false, reviewed: true, updated: ids.length, game_ids: ids });
      }
      if (path === '/api/review/reasons') {
        const reason = { label: String(body.label), own: true, hidden: false, bo3_only: false };
        sides.wins = { ...sides.wins, reasons: [...sides.wins.reasons, reason] };
        return json({ reason, created: true, reasons: sides.wins.reasons });
      }
      return json({});
    }),
  );
  return { gets, posts };
}

const WINS = () => [
  win('w1', { opponent_deck: 'Azorius Lifegain', worth_a_look: ['low_life'], player_life: 3 }),
  win('w2', { opponent_deck: 'Mono-Red Aggro', worth_a_look: ['mulligan', 'toughest_matchup'], mulligans: 1, started_at: '2026-11-30T20:00:00' }),
  win('w3', { opponent_deck: 'Dimir Control', started_at: '2026-11-29T20:00:00' }),
  win('q1', { opponent_deck: 'Golgari Food', quick: true, state: 'quick', total_turns: 1, started_at: '2026-11-28T20:00:00' }),
];

const LOSSES = () => reviewData([loss('a1', { opponent_deck: 'Boros Convoke' })]);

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

describe('Losses | Wins', () => {
  it('reaches the fiftieth win reason without paging the tracker observations', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({
      label: `Win reason ${i + 1}`, own: true, hidden: i === 49, count: 1, before: 0, by_week: [1],
    }));
    stub(LOSSES(), winData(WINS(), { you_said: rows }));
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: 7, wins: true }} />);
    const next = await screen.findByRole('button', { name: 'Next reasons' });
    const tracker = screen.getByText('The tracker saw');
    for (let i = 0; i < 4; i++) await user.click(next);
    expect(next).toBeDisabled();
    expect(screen.getByText('41–50 of 50')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Win reason 50: 1 win/ })).toHaveTextContent('hidden');
    expect(screen.getByText('The tracker saw')).toBe(tracker);
  });

  it('switches the page in the address and keeps the filters and the period', async () => {
    stub(LOSSES(), winData(WINS()));
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: 7, deck: 'Golgari Midrange' }} />);
    await screen.findByRole('article', { name: 'Boros Convoke' });
    const switcher = screen.getByRole('group', { name: 'Review your' });
    expect(within(switcher).getByRole('button', { name: 'Losses' })).toHaveAttribute('aria-pressed', 'true');
    // Losses in the loss red, Wins in the win green.
    expect(within(switcher).getByRole('button', { name: 'Losses' })).toHaveClass('review-result-losses');
    expect(within(switcher).getByRole('button', { name: 'Wins' })).toHaveClass('review-result-wins');
    await user.click(within(switcher).getByRole('button', { name: 'Wins' }));
    expect(window.location.hash).toBe('#/review?result=wins&deck=Golgari+Midrange&days=7');
  });

  it('reads the wins with result=win and says nothing about a backlog', async () => {
    const server = stub(LOSSES(), winData(WINS()));
    render(<ReviewPage route={{ days: 7, wins: true }} />);
    expect(await screen.findByText('wins reviewed in the last 7 days')).toBeInTheDocument();
    expect(server.gets).toEqual(['/api/review?result=win&days=7']);
    expect(within(screen.getByRole('group', { name: 'Review your' })).getByRole('button', { name: 'Wins' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Worth a look', { selector: '.metric-card *' })).toBeInTheDocument();
    expect(screen.queryByText('Left to review')).toBeNull();
    expect(screen.queryByText(/to review/i, { selector: 'button, h2, h3, p, span' })).toBeNull();
    expect(screen.queryByText('Caught up')).toBeNull();
  });
});

describe('the Wins list', () => {
  it('opens on Worth a look with the flagged wins and their pills, then All wins has every one', async () => {
    stub(LOSSES(), winData(WINS()));
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: 7, wins: true }} />);
    await screen.findByRole('article', { name: 'Azorius Lifegain' });
    const tabs = screen.getByRole('group', { name: 'Which wins' });
    expect(within(tabs).getAllByRole('button').map((tab) => tab.textContent?.replace(/\s+/gu, ' ').trim())).toEqual([
      'Worth a look 2',
      'Reviewed 0',
      'All wins 4',
    ]);
    expect(within(tabs).getByRole('button', { name: /Worth a look/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('article', { name: 'Dimir Control' })).toBeNull();
    expect(within(card('Azorius Lifegain')).getByText('Won at 3 life')).toBeInTheDocument();
    expect(within(card('Azorius Lifegain')).getByText(/^Won with/)).toBeInTheDocument();
    expect(within(card('Mono-Red Aggro')).getByText('After a mulligan')).toBeInTheDocument();
    expect(within(card('Mono-Red Aggro')).getByText('Against your toughest matchup')).toBeInTheDocument();
    // The mulligan flag stands in for the Mulligan badge: said once.
    expect(within(card('Mono-Red Aggro')).queryByText('Mulligan')).toBeNull();
    // A quick win folds into one row, cleared at once.
    expect(screen.getByText('1 quick win')).toBeInTheDocument();
    await user.click(within(tabs).getByRole('button', { name: /All wins/ }));
    expect(card('Dimir Control')).toBeInTheDocument();
  });

  it('opens on All wins when nothing is flagged, and says so without debt on Worth a look', async () => {
    stub(LOSSES(), winData([win('w3', { opponent_deck: 'Dimir Control' })]));
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: 30, wins: true }} />);
    await screen.findByRole('article', { name: 'Dimir Control' });
    const tabs = screen.getByRole('group', { name: 'Which wins' });
    expect(within(tabs).getByRole('button', { name: /All wins/ })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(tabs).getByRole('button', { name: /Worth a look/ }));
    const empty = screen.getByText('No wins flagged in the last 7 days.').closest('p') as HTMLElement;
    expect(empty).toHaveTextContent('No wins flagged in the last 7 days. All wins has every one.');
    expect(screen.getByRole('button', { name: 'Show all 1 win' })).toBeInTheDocument();
  });

  it('offers the win reasons, saves one, and adds an own reason on the wins side', async () => {
    const server = stub(LOSSES(), winData(WINS()));
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: 7, wins: true }} />);
    await screen.findByRole('article', { name: 'Azorius Lifegain' });
    const first = card('Azorius Lifegain');
    expect(within(first).queryByRole('button', { name: 'Misplay' })).toBeNull();
    expect(within(first).queryByText('tracker saw this')).toBeNull();
    await user.click(within(first).getByRole('button', { name: 'Played well' }));
    await waitFor(() => expect(server.posts[0]).toEqual({ path: '/api/game/reasons', body: { game_id: 'w1', reason: 'Played well', on: true } }));
    // Kept on Worth a look with Undo, like To review keeps a loss.
    expect(within(card('Azorius Lifegain')).getByText('Saved. Moves to Reviewed.')).toBeInTheDocument();
    await user.click(within(card('Mono-Red Aggro')).getByRole('button', { name: 'Add win reason' }));
    expect(screen.getByText('Available for wins only.')).toBeInTheDocument();
    await user.type(within(card('Mono-Red Aggro')).getByRole('combobox'), 'Read their hand{Enter}');
    await waitFor(() =>
      expect(server.posts.slice(1).map((post) => post.body)).toEqual([
        { label: 'Read their hand', side: 'win' },
        { game_id: 'w2', reason: 'Read their hand', on: true },
      ]),
    );
  });

  it('marks the quick wins in one write', async () => {
    const server = stub(LOSSES(), winData(WINS()));
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: 7, wins: true }} />);
    await screen.findByText('1 quick win');
    await user.click(screen.getByRole('button', { name: 'Mark as nothing to learn' }));
    await waitFor(() => expect(server.posts[0].body).toEqual({ game_ids: ['q1'], nothing_to_learn: true }));
    await waitFor(() => expect(screen.queryByText('1 quick win')).toBeNull());
  });
});

describe('What repeats on the wins', () => {
  it('shows what the tracker saw on wins: beat most, its rows and the win rates', async () => {
    stub(LOSSES(), winData(WINS()));
    render(<ReviewPage route={{ days: 7, wins: true }} />);
    await screen.findByRole('article', { name: 'Azorius Lifegain' });
    const repeats = document.getElementById('review-repeats') as HTMLElement;
    expect(within(repeats).getByText('Beat most')).toBeInTheDocument();
    expect(within(repeats).queryByText('Lost to most')).toBeNull();
    expect(within(repeats).getByRole('button', { name: /^Opponent conceded by turn 6: 1 win/ })).toBeInTheDocument();
    expect(within(repeats).getByRole('button', { name: /^Won at 5 life or less: 1 win/ })).toBeInTheDocument();
    expect(within(repeats).getByText('won · 5 of 8')).toBeInTheDocument();
    expect(within(repeats).getByText('Nothing picked in the last 7 days yet.').closest('p')).toHaveTextContent('Pick a reason on a win');
    expect(within(repeats).getByRole('link', { name: 'Open matchup' })).toHaveAttribute('href', expect.stringContaining('Azorius'));
  });
});

describe('Game details on a win', () => {
  it('heads the recap "Win over" and steps through the wins shown', async () => {
    stub(LOSSES(), winData(WINS()));
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: 7, wins: true }} />);
    await screen.findByRole('article', { name: 'Azorius Lifegain' });
    await user.click(within(card('Azorius Lifegain')).getByRole('button', { name: 'Game details' }));
    const dialog = screen.getByRole('dialog', { name: 'Win over Azorius Lifegain' });
    await within(dialog).findByRole('region', { name: 'Game metrics' });
    expect(dialog.querySelector('.game-banner')).toHaveTextContent(/Win.*Golgari Midrange/);
    expect(within(dialog).getByText('Won at 3 life')).toBeInTheDocument();
    expect(within(dialog).getByText('Win 1 of 2')).toBeInTheDocument();
    expect(within(dialog).getByRole('group', { name: 'Step between wins' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Previous win' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Played well' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Next win' }));
    expect(screen.getByRole('dialog', { name: 'Win over Mono-Red Aggro' })).toBeInTheDocument();
    expect(screen.getByText('Win 2 of 2')).toBeInTheDocument();
  });
});
