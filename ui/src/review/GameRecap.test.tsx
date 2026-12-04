import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { use, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameDetail, GameShare } from '../api';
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
}

function stub(start: ReviewData): Server {
  let data = start;
  const held: Array<() => void> = [];
  const server: Server = {
    posts: [],
    gameReads: [],
    gameAnswers: ['ok'],
    release: () => held.splice(0).forEach((go) => go()),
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
        return json(recapDetail(id));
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
    // Its filter bar is there, in the Live Scoreboard's compact form.
    expect(within(dialog).getByRole('group', { name: 'Timeline filters' })).toBeInTheDocument();
    // Nothing in it leaves the page: card names are hover previews, replay links open a new tab.
    expect(dialog.querySelectorAll('.review-gd-timeline a[href^="#/card"]')).toHaveLength(0);
    const rowLinks = [...dialog.querySelectorAll('.review-gd-timeline a[href]')];
    expect(rowLinks.length).toBeGreaterThan(0);
    for (const link of rowLinks) {
      expect(link.getAttribute('href')).toMatch(/^#\/replay\/a1\?row=/u);
      expect(link).toHaveAttribute('target', '_blank');
    }
    expect(within(dialog).getByRole('heading', { name: 'Their cards you saw' })).toBeInTheDocument();
    expect(within(dialog).getByText('Should have held the removal.')).toBeInTheDocument();
    expect(dialog.textContent).not.toContain(PLAYER_NAME);
    expect(dialog.textContent).not.toContain(OPPONENT_NAME);
    // The page behind keeps its list.
    expect(card('Mono-Red Aggro')).toBeInTheDocument();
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
