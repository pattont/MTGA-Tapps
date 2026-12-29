import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LiveNow } from '../api';
import { LiveBookmarks } from './LiveBookmarks';

const mark = { id: 1, game_id: 'g1', row_id: 23, step: 0, turn: 4, t: 42, note: null, pending: true, created_at: '2026-12-01T12:00:00' };
const live = { game_id: 'g1', in_game: true, live_bookmark: true, bookmarks: [] } as unknown as LiveNow;
const response = (body: unknown) => new Response(JSON.stringify(body));

async function openBookmarks(name: string) {
  const button = screen.getByRole('button', { name });
  expect(button).toHaveAttribute('aria-expanded', 'false');
  await act(async () => fireEvent.click(button));
  expect(button).toHaveAttribute('aria-expanded', 'true');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Live bookmarks', () => {
  it('saves the moment, pauses the undo toast while hovered and removes the mark with Undo', async () => {
    const fetcher = vi.fn(async (path: string) => response(path.endsWith('/live')
      ? { bookmark: mark, created: true } : { removed: mark }));
    vi.stubGlobal('fetch', fetcher);
    vi.useFakeTimers();
    render(<LiveBookmarks now={live} replayAvailable={false} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Bookmark now' })));
    expect(fetcher).toHaveBeenCalledWith('/api/replay-bookmarks/live', expect.objectContaining({ body: '{"game_id":"g1"}' }));
    expect(screen.queryByRole('list')).toBeNull();
    await openBookmarks('Bookmarks (1)');
    expect(screen.getByText('To review')).toBeInTheDocument();
    expect(screen.getByText('Marked during play')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Bookmarks (1)' })).toBeVisible();
    const toast = screen.getByText('Bookmark saved · Turn 4 · 0:42');
    fireEvent.mouseEnter(toast);
    act(() => vi.advanceTimersByTime(3000));
    expect(toast).toBeInTheDocument();
    fireEvent.mouseLeave(toast);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Undo' })));
    expect(fetcher).toHaveBeenCalledWith('/api/replay-bookmarks/remove', expect.objectContaining({ body: '{"id":1}' }));
    expect(screen.queryByText('To review')).toBeNull();
  });

  it('keeps Undo on a duplicate and sorts by moment even with random ids', async () => {
    const old = { ...mark, id: 999999, row_id: 20, turn: 2, t: 10 };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ bookmark: mark, created: true }))
      .mockResolvedValueOnce(response({ bookmark: mark, created: false }))
      .mockResolvedValueOnce(response({ removed: mark }));
    vi.stubGlobal('fetch', fetcher);
    render(<LiveBookmarks now={{ ...live, bookmarks: [old] }} replayAvailable={false} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Bookmark now' })));
    await openBookmarks('Bookmarks (2)');
    const first = screen.getAllByRole('listitem')[0];
    expect(first).toHaveTextContent('0:42');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Bookmark now' })));
    expect(screen.getByText('Already bookmarked · Turn 4 · 0:42')).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Undo' })));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('0:10');
  });

  it('keeps the newest poll while applying an in-flight write and Undo', async () => {
    let resolveSave!: (value: Response) => void;
    const fetcher = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveSave = resolve; }))
      .mockResolvedValueOnce(response({ removed: mark }));
    vi.stubGlobal('fetch', fetcher);
    const { rerender } = render(<LiveBookmarks now={live} replayAvailable={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Bookmark now' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bookmark now' }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    const old = { ...mark, id: 99, row_id: 12, turn: 2, t: 10 };
    rerender(<LiveBookmarks now={{ ...live, bookmarks: [old] }} replayAvailable={false} />);
    await act(async () => resolveSave(response({ bookmark: mark, created: true })));
    await openBookmarks('Bookmarks (2)');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    rerender(<LiveBookmarks now={{ ...live, bookmarks: [old, mark] }} replayAvailable={false} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Undo' })));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('0:10');
  });

  it('closes the list after the last removal and keeps Undo available', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(response({ removed: mark }))
      .mockResolvedValueOnce(response({ bookmark: mark, created: true })));
    render(<LiveBookmarks now={{ ...live, bookmarks: [mark] }} replayAvailable={false} />);
    await openBookmarks('Bookmarks (1)');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Remove the bookmark/ })));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Bookmarks (0)' })).toBeDisabled();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Undo' })));
    await openBookmarks('Bookmarks (1)');
    expect(screen.getByText('To review')).toBeVisible();
  });

  it('lists the last game with a replay link and no create button', async () => {
    render(<LiveBookmarks now={{ ...live, bookmarks: [mark], live_bookmark: false, in_game: false }} replayAvailable />);
    expect(screen.queryByRole('button', { name: 'Bookmark now' })).toBeNull();
    await openBookmarks('Last game bookmarks (1)');
    expect(screen.getByRole('link', { name: 'Open in replay' })).toHaveAttribute('href', expect.stringContaining('row=23'));
  });
});
