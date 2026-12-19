import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReplayBookmark } from '../../bookmarks';
import { BOOKMARK_UNDO_MS } from '../../bookmarks';
import { makeSampleStream } from '../fixtures/sampleStream';
import ReplayPage from './ReplayPage';

vi.mock('@react-three/fiber', () => ({
  Canvas: ({ className }: { className?: string; children?: ReactNode }) => (
    <div className={className} data-testid="replay-canvas" />
  ),
  useFrame: () => undefined,
  useThree: () => undefined,
}));

// Every event its own row, so each moment's anchor is its row with step 0.
const stream = (() => {
  const base = makeSampleStream();
  return { ...base, events: base.events.map((event, i) => ({ ...event, row_id: 500 + i })) };
})();
const START = stream.events.findIndex((e) => e.kind === 'turn');
const nav = stream.events.length - START;
const rel = (index: number) => `Event ${index - START + 1} / ${nav}`;

/** A small bookmarks server in memory; `ready: false` answers as a database without the table. */
function stubServer(initial: ReplayBookmark[] = [], ready = true) {
  let bookmarks = [...initial];
  let nextId = 100;
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.startsWith('/api/replay-bookmarks')) {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        posts.push({ path, body });
        if (path === '/api/replay-bookmarks') {
          const same = bookmarks.find((b) => b.row_id === body.row_id && b.step === body.step);
          if (same) return json({ bookmark: same, created: false });
          const made: ReplayBookmark = {
            id: nextId++,
            game_id: 'game-1',
            row_id: (body.row_id as number | null) ?? null,
            step: (body.step as number) ?? 0,
            turn: (body.turn as number | null) ?? null,
            t: (body.t as number | null) ?? null,
            note: (body.note as string | undefined) ?? null,
            created_at: '2026-12-02T20:00:00',
          };
          bookmarks.push(made);
          return json({ bookmark: made, created: true });
        }
        if (path.endsWith('/note')) {
          const found = bookmarks.find((b) => b.id === body.id)!;
          found.note = (body.note as string | null) ?? null;
          return json({ bookmark: { ...found } });
        }
        if (path.endsWith('/remove')) {
          const found = bookmarks.find((b) => b.id === body.id)!;
          bookmarks = bookmarks.filter((b) => b.id !== body.id);
          return json({ removed: found });
        }
      }
      return json({ ready, game_id: 'game-1', bookmarks, max: 50 });
    }
    if (path.startsWith('/api/replay')) return json(stream);
    return new Response('', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { posts, list: () => bookmarks };
}

function mark(id: number, index: number, note: string | null = null): ReplayBookmark {
  const event = stream.events[index];
  return { id, game_id: 'game-1', row_id: event.row_id ?? null, step: 0, turn: event.turn, t: event.t, note, created_at: '2026-12-02T20:00:00' };
}

function counter() {
  return screen.getByText(/^Event \d+ \/ \d+$/).textContent;
}

async function renderPage() {
  render(<ReplayPage gameId="game-1" at={null} row={null} returnHash={null} />);
  await screen.findByRole('slider', { name: 'Replay position' });
}

describe('Replay bookmarks', () => {
  beforeEach(() => {
    localStorage.clear();
    window.location.hash = '#/replay/game-1';
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((type: string) =>
      type === 'webgl2' || type === 'webgl' ? ({} as unknown as RenderingContext) : null) as typeof HTMLCanvasElement.prototype.getContext);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('jumps to a pin while clipping without changing either boundary or writing bookmarks', async () => {
    const server = stubServer([mark(1, stream.events.length - 1, 'Last action')]);
    await renderPage();
    const pin = await screen.findByRole('button', { name: /Bookmark, .*Last action/ });
    fireEvent.click(screen.getByRole('button', { name: 'Clip' }));
    const bounds = () => ['Clip start', 'Clip end'].map(name => screen.getByRole('slider', { name }).getAttribute('aria-valuenow'));
    const before = bounds();
    fireEvent.click(pin);
    expect(counter()).toBe(rel(stream.events.length - 1));
    expect(bounds()).toEqual(before);
    fireEvent.click(screen.getByRole('button', { name: 'Clip this turn' }));
    expect(bounds()[1]).toBe(String(nav));
    expect(bounds()[0]).not.toBe(before[0]);
    expect(server.posts).toHaveLength(0);
  });

  it('B pauses and Enter saves the original moment and its note in one request', async () => {
    const server = stubServer();
    await renderPage();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: /^Play/ }));
    fireEvent.keyDown(window, { key: 'b' });
    expect(screen.getByRole('button', { name: /^Play/ })).toHaveAttribute('aria-pressed', 'false');
    const field = await screen.findByRole('dialog', { name: 'Bookmark note' });
    expect(server.posts).toHaveLength(0);
    const input = within(field).getByRole('textbox', { name: 'Note for this bookmark' });
    expect(input).toHaveFocus();
    // Typing in the note never drives the replay.
    fireEvent.keyDown(input, { key: 'b' });
    fireEvent.change(input, { target: { value: '  Should have held   the removal ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(server.posts).toHaveLength(1));
    const index = START + 2;
    expect(server.posts[0].path).toBe('/api/replay-bookmarks');
    expect(server.posts[0].body).toEqual({
      game_id: 'game-1',
      row_id: stream.events[index].row_id,
      step: 0,
      turn: stream.events[index].turn,
      t: stream.events[index].t,
      note: 'Should have held the removal',
    });
    expect(screen.queryByRole('dialog', { name: 'Bookmark note' })).toBeNull();
    // Its pin is on the bar, with the note.
    expect(await screen.findByRole('button', { name: /^Bookmark, Turn \d+ · \d+:\d\d: Should have held the removal$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1 bookmark' })).toBeInTheDocument();
  });

  it('Escape cancels a new bookmark even outside the input and leaves clip mode alone', async () => {
    const server = stubServer();
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Clip' }));
    const button = await screen.findByRole('button', { name: 'Bookmark this moment' });
    fireEvent.click(button);
    const input = await screen.findByRole('textbox', { name: 'Note for this bookmark' });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: 'not kept' } });
    button.focus();
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Bookmark note' })).toBeNull();
    expect(screen.queryByRole('button', { name: '1 bookmark' })).toBeNull();
    expect(screen.getByRole('slider', { name: 'Clip start' })).toBeInTheDocument();
    expect(server.posts).toHaveLength(0);
  });

  it('Cancel, a second click or clicking away discards the draft. Save allows a blank note', async () => {
    const server = stubServer();
    await renderPage();
    const button = await screen.findByRole('button', { name: 'Bookmark this moment' });
    for (const cancel of [
      () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })),
      () => fireEvent.click(button),
      () => fireEvent.pointerDown(document.body),
    ]) {
      fireEvent.click(button);
      expect(button).toHaveAttribute('aria-expanded', 'true');
      cancel();
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(server.posts).toHaveLength(0);
    }
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: '1 bookmark' });
    expect(server.posts).toHaveLength(1);
    expect(server.list()[0].note).toBeNull();
  });

  it('B on a moment already bookmarked opens its note instead of making another', async () => {
    const server = stubServer([mark(7, START, 'Kept a one-lander')]);
    await renderPage();
    await screen.findByRole('button', { name: '1 bookmark' });
    fireEvent.keyDown(window, { key: 'B' });
    const input = await screen.findByRole('textbox', { name: 'Note for this bookmark' });
    expect(input).toHaveValue('Kept a one-lander');
    fireEvent.change(input, { target: { value: 'discarded' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(server.posts).toHaveLength(0);
    expect(server.list()[0].note).toBe('Kept a one-lander');
    fireEvent.keyDown(window, { key: 'b' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Note for this bookmark' }), { target: { value: 'Updated' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(server.posts).toEqual([{ path: '/api/replay-bookmarks/note', body: { id: 7, note: 'Updated' } }]);
    await screen.findByRole('button', { name: /^Bookmark, .*: Updated$/ });
  });

  it('pins jump to their moment, and previous / next step between them', async () => {
    stubServer([mark(1, START + 5, 'Late'), mark(2, START + 2, 'Early')]);
    await renderPage();
    const early = await screen.findByRole('button', { name: /^Bookmark, .*: Early$/ });
    const late = screen.getByRole('button', { name: /^Bookmark, .*: Late$/ });
    // Pins are buttons in the tab order, in game order on the bar.
    expect(early.tagName).toBe('BUTTON');
    expect(Number.parseFloat(early.style.left)).toBeLessThan(Number.parseFloat(late.style.left));
    expect(within(late).getByText('Late')).toBeInTheDocument();
    fireEvent.click(late);
    expect(counter()).toBe(rel(START + 5));
    fireEvent.click(screen.getByRole('button', { name: 'Previous bookmark' }));
    expect(counter()).toBe(rel(START + 2));
    expect(screen.getByRole('button', { name: 'Previous bookmark' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next bookmark' }));
    expect(counter()).toBe(rel(START + 5));
  });

  it('the list jumps, changes a note, and removes with Undo for a few seconds', async () => {
    const server = stubServer([mark(1, START + 2, 'First look'), mark(2, START + 4)]);
    await renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '2 bookmarks' }));
    const list = screen.getByRole('dialog', { name: "This game's bookmarks" });
    expect(within(list).getByText('No note')).toBeInTheDocument();
    fireEvent.click(within(list).getByText('First look'));
    expect(counter()).toBe(rel(START + 2));

    const rows = within(list).getAllByRole('listitem');
    fireEvent.click(within(rows[1]).getByRole('button', { name: /^Change the note/ }));
    const input = within(list).getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Their sweeper' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(within(list).getByText('Their sweeper')).toBeInTheDocument());
    expect(server.posts.at(-1)).toEqual({ path: '/api/replay-bookmarks/note', body: { id: 2, note: 'Their sweeper' } });

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(within(rows[0]).getByRole('button', { name: /^Remove the bookmark/ }));
    // No question asked: it goes at once, with Undo.
    await waitFor(() => expect(server.list()).toHaveLength(1));
    expect(screen.getByText(/Bookmark removed\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(server.list()).toHaveLength(2));
    expect(server.posts.at(-1)?.body).toMatchObject({ row_id: stream.events[START + 2].row_id, note: 'First look' });
    expect(await screen.findByRole('button', { name: '2 bookmarks' })).toBeInTheDocument();

    // Undo is offered only for a few seconds. (The list stayed open.)
    const again = screen.getByRole('dialog', { name: "This game's bookmarks" });
    fireEvent.click(within(within(again).getAllByRole('listitem')[0]).getByRole('button', { name: /^Remove the bookmark/ }));
    await screen.findByRole('button', { name: 'Undo' });
    await act(async () => {
      vi.advanceTimersByTime(BOOKMARK_UNDO_MS + 50);
    });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('does nothing while the video export is open: no B, the button disabled', async () => {
    const server = stubServer();
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Export video/ }));
    fireEvent.keyDown(window, { key: 'b' });
    const button = await screen.findByRole('button', { name: 'Bookmark this moment' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', expect.stringContaining('video export'));
    expect(screen.queryByRole('dialog', { name: 'Bookmark note' })).toBeNull();
    expect(server.posts).toHaveLength(0);
  });

  it('shows no bookmark controls on a database without the table', async () => {
    stubServer([], false);
    await renderPage();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/replay-bookmarks?game_id=game-1', expect.anything()));
    fireEvent.keyDown(window, { key: 'b' });
    expect(screen.queryByRole('group', { name: 'Bookmarks' })).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Bookmark note' })).toBeNull();
  });

  it('keeps every bookmark control in the replay-wide-only set', async () => {
    stubServer([mark(1, START + 2, 'x')]);
    await renderPage();
    await screen.findByRole('button', { name: '1 bookmark' });
    expect(screen.getByRole('group', { name: 'Bookmarks' })).toHaveClass('replay-wide-only');
    expect(screen.getByRole('button', { name: /^Bookmark, / }).closest('.replay-scrub-pins')).toHaveClass('replay-wide-only');
  });
});
