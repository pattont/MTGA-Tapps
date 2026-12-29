import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReplayBookmark } from '../bookmarks';
import { parseReplayRoute } from '../routes';
import { loss, recapDetail, reviewData } from './reviewFixture';
import { lossState, quickToFold, tabList } from './reviewModel';
import { ReviewPage } from './ReviewPage';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status });
}

const MARKS: ReplayBookmark[] = [
  { id: 1, game_id: 'a1', row_id: 77, step: 1, turn: 6, t: 200, note: 'Swung into an open Sheoldred', created_at: '2026-12-01T20:00:00' },
  { id: 2, game_id: 'a1', row_id: 80, step: 0, turn: 7, t: 260, note: null, created_at: '2026-12-01T20:01:00' },
];

function stub(losses: ReturnType<typeof loss>[], wins = false) {
  const reads: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = String(url);
      if (path.startsWith('/api/replay-bookmarks?')) {
        reads.push(path);
        const id = new URLSearchParams(path.split('?')[1]).get('game_id');
        return json({ ready: true, game_id: id, bookmarks: id === 'a1' ? MARKS : [], max: 50 });
      }
      if (path.startsWith('/api/game/share')) return json({}, 404);
      if (path.startsWith('/api/game?')) return json(recapDetail(new URLSearchParams(path.split('?')[1]).get('id') ?? ''));
      return json(reviewData(losses, wins ? { result: 'win' } : {}));
    }),
  );
  return reads;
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
});

const LOSSES = () => [
  loss('a1', { opponent_deck: 'Azorius Lifegain', bookmarks: 2, reviewed: true, state: 'note', replay: { state: 'recorded', reason: null } }),
  loss('a2', { opponent_deck: 'Mono-Red Aggro', started_at: '2026-11-30T20:00:00', bookmarks: 0 }),
];

describe('Review page: bookmarks', () => {
  it('a card says how many bookmarks its game has, in gold; none says nothing', async () => {
    stub(LOSSES());
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: null }} />);
    await user.click(await screen.findByRole('button', { name: /^All losses/ }));
    const first = (await screen.findByText('Azorius Lifegain')).closest('article') as HTMLElement;
    expect(within(first).getByText('2 bookmarks')).toHaveClass('review-bookmark-pill');
    const second = screen.getByRole('article', { name: 'Mono-Red Aggro' });
    expect(within(second).queryByText(/bookmark/)).toBeNull();
  });

  it('Game details lists them above the timeline, each opening the replay at its moment in a new tab', async () => {
    const reads = stub(LOSSES());
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: null }} />);
    // Bookmarked, so reviewed: it is under Reviewed and All losses, not To review.
    await user.click(await screen.findByRole('button', { name: /^Reviewed/ }));
    const first = (await screen.findByText('Azorius Lifegain')).closest('article') as HTMLElement;
    await user.click(within(first).getByRole('button', { name: 'Game details' }));
    const dialog = screen.getByRole('dialog', { name: 'Loss to Azorius Lifegain' });
    const heading = await within(dialog).findByRole('heading', { name: 'Your bookmarks' });
    const section = heading.closest('section') as HTMLElement;
    // Above the timeline.
    const timeline = within(dialog).getByRole('heading', { name: 'Timeline' });
    expect(heading.compareDocumentPosition(timeline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const items = within(section).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Swung into an open Sheoldred');
    expect(items[0]).toHaveTextContent('3:20');
    expect(items[1]).toHaveTextContent('No note');
    const open = within(items[0]).getByRole('link', { name: /Open in replay/ });
    expect(open).toHaveAttribute('target', '_blank');
    expect(open).toHaveAttribute('rel', 'noreferrer');
    expect(open).toHaveClass('replay-wide-only');
    expect(parseReplayRoute(open.getAttribute('href')!)).toMatchObject({ gameId: 'a1', row: 77, step: 1, turn: 6 });
    // Review can also remove a bookmark.
    expect(within(section).getAllByRole('button', { name: /Remove/ })).toHaveLength(2);
    expect(reads).toEqual(['/api/replay-bookmarks?game_id=a1']);
  });

  it('works on the wins side too', async () => {
    stub([loss('a1', { opponent_deck: 'Azorius Lifegain', bookmarks: 2, reviewed: true, state: 'note' })], true);
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: null, wins: true }} />);
    const first = (await screen.findByText('Azorius Lifegain')).closest('article') as HTMLElement;
    expect(within(first).getByText('2 bookmarks')).toBeInTheDocument();
    await user.click(within(first).getByRole('button', { name: 'Game details' }));
    const dialog = screen.getByRole('dialog', { name: 'Win over Azorius Lifegain' });
    expect(await within(dialog).findByText('Swung into an open Sheoldred')).toBeInTheDocument();
  });

  it('asks for no bookmarks from a tracker without the table', async () => {
    const reads = stub([loss('a3', { opponent_deck: 'Dimir Control' })]);
    const user = userEvent.setup();
    render(<ReviewPage route={{ days: null }} />);
    const card = (await screen.findByText('Dimir Control')).closest('article') as HTMLElement;
    await user.click(within(card).getByRole('button', { name: 'Game details' }));
    await screen.findByRole('dialog', { name: 'Loss to Dimir Control' });
    expect(reads).toEqual([]);
  });

  it('a bookmark reviews a game as a note does', () => {
    const base = { reasons: [], nothing_to_learn: false, note: '', tags: [], quick: false };
    expect(lossState({ ...base, bookmarks: 1 })).toBe('note');
    expect(lossState({ ...base, bookmarks: 1, pending_bookmarks: 1 })).toBe('to_review');
    expect(lossState({ ...base, bookmarks: 0 })).toBe('to_review');
    expect(lossState({ ...base, quick: true, bookmarks: 2 })).toBe('note');
    expect(lossState({ ...base, quick: true, bookmarks: 1, pending_bookmarks: 1 })).toBe('to_review');
    const pending = loss('a1', { quick: true, bookmarks: 1, pending_bookmarks: 1 });
    expect(tabList([pending], 'to_review')).toEqual([pending]);
    expect(tabList([pending], 'worth')).toEqual([pending]);
    expect(quickToFold([pending])).toEqual([]);
  });
});
