import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewData, ReviewLoss } from './reviewApi';
import { loss, reviewData } from './reviewFixture';
import { withChanges } from './reviewModel';
import { ReviewPage } from './ReviewPage';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status });
}

interface Call {
  path: string;
  body: Record<string, unknown> | null;
}

/**
 * A server holding one payload: GETs answer it, game writes change it as the
 * real one would; `fail` answers a write path with a refusal instead, and
 * `hold` keeps a write waiting until it is let go.
 */
function stubServer(start: ReviewData, options: { fail?: Record<string, [number, string]>; failGet?: boolean } = {}) {
  let data = start;
  const calls: Call[] = [];
  const held: Array<() => void> = [];
  const server = {
    calls,
    hold: false,
    release: () => held.splice(0).forEach((go) => go()),
    gets: () => calls.filter((call) => call.path.startsWith('/api/review?') || call.path === '/api/review').length,
    posts: (path: string) => calls.filter((call) => call.path === path && call.body).map((call) => call.body),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      calls.push({ path, body });
      if (!body) {
        if (options.failGet) return json({ error: 'database not found' }, 404);
        return json(data);
      }
      if (server.hold) await new Promise<void>((go) => held.push(go));
      const refusal = options.fail?.[path];
      if (refusal) return json({ error: refusal[1] }, refusal[0]);
      if (path === '/api/game/reasons') {
        const ids = (body.game_ids as string[] | undefined) ?? [String(body.game_id)];
        const change: Record<string, { reasons?: string[]; nothing_to_learn?: boolean }> = {};
        for (const id of ids) {
          const current = data.loss_games.find((item) => item.game_id === id) as ReviewLoss;
          if ('reason' in body) {
            const reasons = body.on
              ? [...current.reasons, String(body.reason)]
              : current.reasons.filter((reason) => reason !== body.reason);
            change[id] = { reasons, ...(body.on ? { nothing_to_learn: false } : {}) };
          } else {
            change[id] = { nothing_to_learn: Boolean(body.nothing_to_learn) };
          }
        }
        data = withChanges(data, change);
        if (body.game_ids) return json({ updated: ids.length, game_ids: ids });
        const after = data.loss_games.find((item) => item.game_id === ids[0]) as ReviewLoss;
        return json({ game_id: ids[0], reasons: after.reasons, nothing_to_learn: after.nothing_to_learn, reviewed: after.reviewed });
      }
      if (path === '/api/game/annotation') {
        data = withChanges(data, { [String(body.game_id)]: { note: String(body.note) } });
        return json({ game_id: body.game_id, note: body.note, tags: [] });
      }
      if (path === '/api/review/reasons') {
        const option = { label: String(body.label), own: true, hidden: Boolean(body.hidden), bo3_only: false };
        const reasons = [...data.reasons.filter((item) => item.label !== option.label), option];
        data = { ...data, reasons };
        return json({ reason: option, created: !('hidden' in body), reasons });
      }
      return json({});
    }),
  );
  return server;
}

const ROUTE = { days: 7 };

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.location.hash = '';
});

/** A loss card is named by its opponent deck. */
function cardName(name: string): string {
  return name;
}

function card(name: string): HTMLElement {
  return screen.getByRole('article', { name: cardName(name) }) as HTMLElement;
}

const THREE = () => [
  loss('a1', { opponent_deck: 'Azorius Lifegain', suggested: ['Flood'], flags: ['flood'], has_second_opinion: true }),
  loss('a2', { opponent_deck: 'Mono-Red Aggro', started_at: '2026-11-30T20:00:00' }),
  loss('q1', { opponent_deck: 'Dimir Control', quick: true, state: 'quick', total_turns: 1, started_at: '2026-11-29T20:00:00' }),
];

describe('Review page: what it shows', () => {
  it('shows the count, the strip, the tiles and a card per loss with its facts and links', async () => {
    stubServer(reviewData(THREE()));
    render(<ReviewPage route={ROUTE} />);
    expect(await screen.findByText('losses reviewed in the last 7 days')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '3 losses, oldest first: 0 reviewed, 3 to review.' })).toBeInTheDocument();
    expect(screen.getByText('Left to review').closest('article')).toHaveTextContent('3');
    expect(screen.getByText('Reviewed this week').closest('article')).toHaveTextContent('last review Nov 18');
    expect(screen.queryByText(/Bookmarks/)).toBeNull();

    const first = card('Azorius Lifegain');
    // The badge is a label, not a link or a button.
    const badge = within(first).getByText('AI Coach');
    expect(badge).toHaveClass('review-ai-badge');
    expect(badge.tagName).toBe('SPAN');
    expect(within(first).queryByRole('button', { name: 'AI Coach' })).toBeNull();
    expect(within(first).getByText('Conceded on turn 8')).toBeInTheDocument();
    expect(within(first).getByText('Flood', { selector: '.badge' })).toBeInTheDocument();
    // The tracker's suggestion is marked, never picked.
    const flood = within(first).getByRole('button', { name: /^Flood/ });
    expect(flood).toHaveAttribute('aria-pressed', 'false');
    expect(flood).toHaveClass('review-chip-suggested');
    expect(within(flood).getByText('tracker saw this')).toBeInTheDocument();
    expect(within(first).queryByRole('button', { name: 'Sideboarding' })).toBeNull();
    expect(within(first).getByRole('button', { name: 'Game details' })).toBeInTheDocument();
    expect(within(first).getByRole('button', { name: 'Share' })).toBeInTheDocument();
    const replay = within(first).getByRole('link', { name: 'Watch replay' });
    expect(replay).toHaveClass('replay-wide-only');
    expect(replay).toHaveAttribute('href', '#/replay/a1?return=%23%2Freview%3Fdays%3D7');

    // The quick concession folds into one row, out of the list but in the count.
    expect(screen.queryByRole('article', { name: cardName('Dimir Control') })).toBeNull();
    expect(screen.getByText('1 quick concession')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /To review 3/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Showing 2 of 2')).toBeInTheDocument();
  });

  it('says you are caught up when every loss is reviewed', async () => {
    const done = [loss('a', { reasons: ['Tilted'], state: 'reason', reviewed: true, after_two_losses: true })];
    stubServer(reviewData(done));
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    expect(await screen.findByText('You are caught up')).toBeInTheDocument();
    expect(screen.getByText('Caught up')).toBeInTheDocument();
    expect(screen.getByText('Where you and the tracker agree')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Look at the last 30 days' }));
    expect(window.location.hash).toBe('#/review');
  });

  it('says so when the period has no losses', async () => {
    stubServer(reviewData([]));
    render(<ReviewPage route={ROUTE} />);
    expect(await screen.findByText('No losses in the last 7 days.')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /losses, oldest first/ })).toBeNull();
  });

  it('keeps the tracker half and leaves out the chips on a database the tracker has not opened', async () => {
    stubServer(reviewData(THREE(), { ready: false }));
    render(<ReviewPage route={ROUTE} />);
    expect(await screen.findByText(/Restart the tracker to pick reasons/)).toBeInTheDocument();
    expect(screen.queryByText('What decided it?')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Nothing to learn' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark as nothing to learn' })).toBeNull();
    expect(screen.getByText('The tracker saw')).toBeInTheDocument();
    // Notes still work: they make a loss reviewed without the tables.
    expect(screen.getAllByRole('button', { name: /Add a note/ })).toHaveLength(2);
  });

  it('shows an error with Try again', async () => {
    stubServer(reviewData([]), { failGet: true });
    render(<ReviewPage route={ROUTE} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Review API returned 404: database not found');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('Review page: opponent colors', () => {
  const FOUR = () => [
    loss('w1', { opponent_deck: 'Azorius Lifegain', colors: 'WU' }),
    loss('r1', { opponent_deck: 'Mono-Red Aggro', colors: 'R', started_at: '2026-11-30T20:00:00' }),
    loss('r2', { opponent_deck: 'Red Burn', colors: 'R', started_at: '2026-11-29T20:00:00', reviewed: true, state: 'reason', reasons: ['Misplay'] }),
    loss('n1', { opponent_deck: 'Unknown Pile', colors: '', started_at: '2026-11-28T20:00:00' }),
  ];

  afterEach(() => {
    window.location.hash = '';
  });

  it('offers the colors of the games in view and puts the pick in the address', async () => {
    const user = userEvent.setup();
    stubServer(reviewData(FOUR()));
    render(<ReviewPage route={ROUTE} />);
    await screen.findByRole('article', { name: cardName('Azorius Lifegain') });
    await user.click(screen.getByRole('button', { name: 'Their colors: Any colors' }));
    const options = within(screen.getByRole('listbox', { name: 'Their colors' })).getAllByRole('option');
    expect(options.map((option) => option.getAttribute('aria-label') ?? option.textContent)).toEqual([
      'Any colors',
      'Mono-Red, 2 games',
      'Azorius, 1 game',
    ]);
    await user.click(options[1]);
    expect(window.location.hash).toBe('#/review?days=7&opp=R');
  });

  it('narrows the list and its tabs to those games, and leaves the summary whole', async () => {
    const user = userEvent.setup();
    stubServer(reviewData(FOUR()));
    render(<ReviewPage route={{ ...ROUTE, opp: 'R' }} />);
    await screen.findByRole('article', { name: cardName('Mono-Red Aggro') });
    expect(screen.queryByRole('article', { name: cardName('Azorius Lifegain') })).toBeNull();
    expect(screen.getByRole('button', { name: 'Their colors: Mono-Red' })).toBeInTheDocument();
    // The tabs count the red games; the strip above still counts every loss.
    expect(screen.getByRole('button', { name: /To review 1/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Reviewed 1/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /All losses 2/ })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /^4 losses, oldest first/ })).toBeInTheDocument();
    const line = screen.getByText('Showing losses against').closest('.review-filter-line') as HTMLElement;
    expect(line).toHaveTextContent('Mono-Red');
    expect(line).toHaveTextContent('2 of 4 losses');
    // The pill's × takes the filter off.
    await user.click(within(line).getByRole('button', { name: 'Stop showing only Mono-Red' }));
    expect(window.location.hash).toBe('#/review?days=7');
  });

  it('says so when nothing against those colors is left on a tab', async () => {
    stubServer(reviewData(FOUR()));
    render(<ReviewPage route={{ ...ROUTE, opp: 'BG' }} />);
    expect(await screen.findByText('No losses against Golgari left to review.')).toBeInTheDocument();
    // A combination no game in view has is still shown as picked.
    expect(screen.getByRole('button', { name: 'Their colors: Golgari' })).toBeInTheDocument();
  });
});

describe('Review page: writes', () => {
  it('picks a reason at once, saves it, reads again, and keeps the card with Undo', async () => {
    const server = stubServer(reviewData(THREE()));
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('losses reviewed in the last 7 days');
    server.hold = true;
    await user.click(within(card('Mono-Red Aggro')).getByRole('button', { name: 'Misplay' }));
    // Shown before the server answers.
    expect(within(card('Mono-Red Aggro')).getByRole('button', { name: 'Misplay' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Reviewed 1/ })).toBeInTheDocument();
    const reads = server.gets();
    server.release();
    await waitFor(() => expect(server.gets()).toBe(reads + 1));
    expect(server.posts('/api/game/reasons')).toEqual([{ game_id: 'a2', reason: 'Misplay', on: true }]);
    const saved = card('Mono-Red Aggro');
    expect(within(saved).getByText('Saved. Moves to Reviewed.')).toBeInTheDocument();
    server.hold = false;
    await user.click(within(saved).getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(server.posts('/api/game/reasons').at(-1)).toEqual({ game_id: 'a2', reason: 'Misplay', on: false }),
    );
    await waitFor(() => expect(within(card('Mono-Red Aggro')).queryByText('Saved. Moves to Reviewed.')).toBeNull());
  });

  it('puts a refused reason back and says so', async () => {
    stubServer(reviewData(THREE()), { fail: { '/api/game/reasons': [400, 'That game is not a loss.'] } });
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('losses reviewed in the last 7 days');
    await user.click(within(card('Mono-Red Aggro')).getByRole('button', { name: 'Misplay' }));
    expect(await within(card('Mono-Red Aggro')).findByRole('alert')).toHaveTextContent(
      'Misplay was not saved and was put back. That game is not a loss.',
    );
    expect(within(card('Mono-Red Aggro')).getByRole('button', { name: 'Misplay' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /To review 3/ })).toBeInTheDocument();
  });

  it('marks Nothing to learn, and takes it back on a refusal', async () => {
    const ok = stubServer(reviewData(THREE()));
    const user = userEvent.setup();
    const { unmount } = render(<ReviewPage route={ROUTE} />);
    await screen.findByText('losses reviewed in the last 7 days');
    await user.click(within(card('Mono-Red Aggro')).getByRole('button', { name: 'Nothing to learn' }));
    expect(within(card('Mono-Red Aggro')).getByText('Marked nothing to learn')).toBeInTheDocument();
    await waitFor(() => expect(ok.posts('/api/game/reasons')).toEqual([{ game_id: 'a2', nothing_to_learn: true }]));
    unmount();
    vi.unstubAllGlobals();

    stubServer(reviewData(THREE()), { fail: { '/api/game/reasons': [503, 'The database is busy.'] } });
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('losses reviewed in the last 7 days');
    await user.click(within(card('Mono-Red Aggro')).getByRole('button', { name: 'Nothing to learn' }));
    expect(await within(card('Mono-Red Aggro')).findByRole('alert')).toHaveTextContent('Nothing to learn was not saved. The database is busy.');
    expect(within(card('Mono-Red Aggro')).queryByText('Marked nothing to learn')).toBeNull();
  });

  it('marks the quick concessions in one write, and brings them back on a refusal', async () => {
    const server = stubServer(reviewData(THREE()));
    const user = userEvent.setup();
    const { unmount } = render(<ReviewPage route={ROUTE} />);
    await screen.findByText('1 quick concession');
    await user.click(screen.getByRole('button', { name: 'Mark as nothing to learn' }));
    await waitFor(() => expect(screen.queryByText('1 quick concession')).toBeNull());
    expect(server.posts('/api/game/reasons')).toEqual([{ game_ids: ['q1'], nothing_to_learn: true }]);
    unmount();
    vi.unstubAllGlobals();

    stubServer(reviewData(THREE()), { fail: { '/api/game/reasons': [404, 'No recorded game for id: q1'] } });
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('1 quick concession');
    await user.click(screen.getByRole('button', { name: 'Mark as nothing to learn' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('They were not marked and are back in the list. No recorded game for id: q1');
    expect(screen.getByText('1 quick concession')).toBeInTheDocument();
  });

  it('saves a note without touching the tags, and keeps the text on a refusal', async () => {
    const server = stubServer(reviewData(THREE()));
    const user = userEvent.setup();
    const { unmount } = render(<ReviewPage route={ROUTE} />);
    await screen.findByText('losses reviewed in the last 7 days');
    await user.click(within(card('Mono-Red Aggro')).getByRole('button', { name: /Add a note/ }));
    await user.type(within(card('Mono-Red Aggro')).getByRole('textbox', { name: 'Note for this loss' }), 'Held removal too long.');
    await user.click(within(card('Mono-Red Aggro')).getByRole('button', { name: 'Save note' }));
    expect(await within(card('Mono-Red Aggro')).findByText('Held removal too long.')).toHaveClass('review-quote');
    // No "tags" key: the stored tags stay as they are.
    expect(server.posts('/api/game/annotation')).toEqual([{ game_id: 'a2', note: 'Held removal too long.' }]);
    unmount();
    vi.unstubAllGlobals();

    stubServer(reviewData(THREE()), { fail: { '/api/game/annotation': [500, 'OperationalError: locked'] } });
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('losses reviewed in the last 7 days');
    await user.click(within(card('Mono-Red Aggro')).getByRole('button', { name: /Add a note/ }));
    await user.type(within(card('Mono-Red Aggro')).getByRole('textbox', { name: 'Note for this loss' }), 'Keep me');
    await user.click(within(card('Mono-Red Aggro')).getByRole('button', { name: 'Save note' }));
    expect(await within(card('Mono-Red Aggro')).findByRole('alert')).toHaveTextContent('The note was not saved. OperationalError: locked');
    expect(within(card('Mono-Red Aggro')).getByRole('textbox', { name: 'Note for this loss' })).toHaveValue('Keep me');
  });

  it('offers an existing reason before making a new one, then picks it', async () => {
    const server = stubServer(reviewData(THREE()));
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('losses reviewed in the last 7 days');
    await user.click(within(card('Mono-Red Aggro')).getByRole('button', { name: /Add loss reason/ }));
    const box = screen.getByRole('combobox', { name: /Add loss reason/ });
    await user.type(box, 'rope');
    const options = within(screen.getByRole('listbox', { name: 'Reasons' })).getAllByRole('option').map((option) => option.textContent);
    expect(options[0]).toContain('Roper');
    expect(options[0]).toContain('switched off here');
    expect(options.at(-1)).toContain('Add "rope" to losses');
    await user.keyboard('{Enter}');
    // A reason switched off here is shown again first, then picked on this game.
    await waitFor(() => expect(server.posts('/api/game/reasons')).toEqual([{ game_id: 'a2', reason: 'Roper', on: true }]));
    expect(server.posts('/api/review/reasons')).toEqual([{ label: 'Roper' }]);
    expect(within(card('Mono-Red Aggro')).getByRole('button', { name: 'Roper' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('Review page: What repeats', () => {
  it('pages reasons locally, keeping their scale and the active game filter', async () => {
    const rows = Array.from({ length: 14 }, (_, i) => ({
      label: `Reason ${i + 1}`, own: true, hidden: false, count: i === 0 ? 2 : 1, before: 0, by_week: [i === 0 ? 2 : 1],
    }));
    const server = stubServer(reviewData([
      loss('a', { reasons: rows.map((row) => row.label), reviewed: true, state: 'reason', opponent_deck: 'Golgari Food' }),
      loss('b', { reasons: ['Reason 1'], reviewed: true, state: 'reason', opponent_deck: 'Boros Heroic' }),
    ], { you_said: rows }));
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    const pager = within(await screen.findByRole('navigation', { name: 'Review reasons' }));
    const previous = pager.getByRole('button', { name: 'Previous reasons' });
    const next = pager.getByRole('button', { name: 'Next reasons' });
    const visibleRows = () => screen.getAllByRole('button', { name: /^Reason \d+:/ });
    expect(previous).toBeDisabled();
    expect(pager.getByText('1–10 of 14')).toBeInTheDocument();
    expect(visibleRows()).toHaveLength(10);
    await user.click(next);
    expect(next).toBeDisabled();
    expect(pager.getByText('11–14 of 14')).toBeInTheDocument();
    expect(visibleRows()).toHaveLength(4);
    const last = screen.getByRole('button', { name: /^Reason 14:/ });
    expect(last.querySelector('.review-bar i')).toHaveStyle({ width: '50%' });
    await user.click(last);
    await user.click(previous);
    expect(card('Golgari Food')).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Boros Heroic' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Stop showing only Reason 14' })).toBeInTheDocument();
    await user.click(next);
    expect(last).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Show all 14' }));
    expect(visibleRows()).toHaveLength(14);
    expect(screen.queryByRole('navigation', { name: 'Review reasons' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show 10 per page' }));
    expect(screen.getByText('11–14 of 14')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Reason 14:/ })).toHaveAttribute('aria-pressed', 'true');
    expect(server.gets()).toBe(1);
  });

  it('filters the Reviewed tab by a reason you said, and All losses by what the tracker saw', async () => {
    const data = reviewData(
      [
        loss('a', { reasons: ['Misplay'], reviewed: true, state: 'reason', opponent_deck: 'Golgari Food' }),
        loss('b', { reasons: ['Tilted'], reviewed: true, state: 'reason', opponent_deck: 'Boros Heroic', flags: ['flood'] }),
        loss('c', { opponent_deck: 'Mono-Red Aggro' }),
      ],
      {
        you_said: [
          { label: 'Misplay', own: false, hidden: false, count: 1, before: 0, by_week: [1] },
          { label: 'Tilted', own: false, hidden: false, count: 1, before: 2, by_week: [1] },
        ],
      },
    );
    stubServer(data);
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    await user.click(await screen.findByRole('button', { name: /^Misplay: 1 loss, 1 more than the 7 days before/ }));
    expect(screen.queryByRole('navigation', { name: 'Review reasons' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show all 2' })).toBeNull();
    expect(screen.getByRole('button', { name: /Reviewed 2/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Showing losses where you said')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: cardName('Golgari Food') })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: cardName('Boros Heroic') })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Flood: 1 loss/ }));
    expect(screen.getByRole('button', { name: /All losses 3/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Showing losses where the tracker saw')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: cardName('Boros Heroic') })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: cardName('Golgari Food') })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Stop showing only Flood' }));
    expect(screen.getByRole('article', { name: cardName('Golgari Food') })).toBeInTheDocument();
    // The deck lost to most links to its matchup page with the page's filters.
    expect(screen.getByRole('link', { name: 'Open matchup' })).toHaveAttribute('href', '#/matchup/Mono-Red%20Aggro?days=7');
    expect(screen.getByText('On the play', { selector: '.review-on-play' }).closest('.review-side-line')).toHaveTextContent('86% lost · 6 of 7');
    expect(screen.getByText('The 7 days before: lost 67% on the play, no games on the draw.')).toBeInTheDocument();
    // A tracker row at 0 now and 0 before is left out.
    expect(screen.queryByText('Land streak')).toBeNull();
  });

  it('with nothing picked, offers the notes without a reason', async () => {
    const data = reviewData([loss('n', { note: 'Kept a two-lander.', reviewed: true, state: 'note' })], {
      notes_without_reason: [
        { game_id: 'n', started_at: '2026-12-01T21:40:00', note: 'Kept a two-lander.', deck: 'Golgari Midrange', opponent_deck: null },
      ],
    });
    const server = stubServer(data);
    const user = userEvent.setup();
    render(<ReviewPage route={ROUTE} />);
    const message = await screen.findByText('Nothing picked in the last 7 days yet.');
    // Two separate blocks: the message in its own box, then the offer under its own heading.
    expect(message.closest('p')).toHaveClass('review-empty-message');
    const blocks = [...document.querySelectorAll('.review-empty-said > .review-said-block')];
    expect(blocks.map((block) => block.querySelector('h5')?.textContent)).toEqual(['A note without a reason']);
    expect(screen.getByRole('region', { name: 'A note without a reason' })).toBe(blocks[0]);
    const note = screen.getByText('Kept a two-lander.', { selector: '.review-suggest-note .review-quote' }).closest('.review-suggest-note') as HTMLElement;
    await user.click(within(note).getByRole('button', { name: 'Bad keep' }));
    await waitFor(() => expect(server.posts('/api/game/reasons')).toEqual([{ game_id: 'n', reason: 'Bad keep', on: true }]));
  });

  it('sends Manage reasons to the one editor, in Settings, on the side shown', async () => {
    stubServer(
      reviewData(THREE(), { you_said: [{ label: 'Shuffler', own: true, hidden: false, count: 1, before: null, by_week: [1] }] }),
    );
    render(<ReviewPage route={ROUTE} />);
    expect(await screen.findByRole('link', { name: 'Manage reasons' })).toHaveAttribute(
      'href',
      '#/settings?section=settings-review-reasons',
    );
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('says once that the old tags are now reasons, until the note is closed', async () => {
    window.localStorage.removeItem('tapps.review.tagsConverted');
    stubServer(reviewData(THREE(), { tags_converted: { shown: 6, hidden: 18 } }));
    const user = userEvent.setup();
    const view = render(<ReviewPage route={ROUTE} />);
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent('Your tags are now reasons: 6 shown, 18 hidden.');
    expect(within(note).getByRole('link', { name: 'Tidy them in Settings' })).toHaveAttribute(
      'href',
      '#/settings?section=settings-review-reasons',
    );
    await user.click(within(note).getByRole('button', { name: 'Close this note' }));
    expect(screen.queryByRole('note')).toBeNull();
    view.unmount();
    render(<ReviewPage route={ROUTE} />);
    await screen.findByText('losses reviewed in the last 7 days');
    expect(screen.queryByRole('note')).toBeNull();
    window.localStorage.removeItem('tapps.review.tagsConverted');
  });
});
