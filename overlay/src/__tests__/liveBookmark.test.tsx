import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bookmarkGame, LiveBookmark, useLiveBookmark } from '../liveBookmark';
import { inGamePayload } from './fixtures';
import { tauri } from '../tauri';

const game = { ...inGamePayload(), live_bookmark: { game_id: 'game-1', turn: 5 } };
function TestControl({ showIcon = true }: { showIcon?: boolean }) {
  return <LiveBookmark showIcon={showIcon} control={useLiveBookmark(game, true)} />;
}
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('Live bookmark', () => {
  it('keeps shortcut feedback and Undo available with the icon hidden', async () => {
    const listen = vi.spyOn(tauri, 'listen').mockResolvedValue(() => {});
    const invoke = vi.spyOn(tauri, 'invoke').mockImplementation(async command =>
      (command === 'live_bookmark_write' ? { created: true, bookmark: { id: 8, turn: 5 } } : undefined) as never);
    render(<TestControl showIcon={false} />);
    expect(screen.queryByRole('button', { name: 'Bookmark this moment' })).toBeNull();
    const shortcut = listen.mock.calls.find(([name]) => name === 'overlay-bookmark')![1];
    shortcut(undefined);
    await screen.findByText('Turn 5 bookmarked');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByText('Bookmark removed');
    expect(invoke).toHaveBeenCalledWith('live_bookmark_write', { removeId: 8 });
  });

  it('only permits an eligible live game', () => {
    expect(bookmarkGame(game, true)).toBe('game-1');
    expect(bookmarkGame(game, false)).toBeNull();
    expect(bookmarkGame({ ...game, live_bookmark: null }, true)).toBeNull();
    expect(bookmarkGame({ ...game, state: { ...game.state!, game_over: true } }, true)).toBeNull();
    expect(bookmarkGame({ ...game, state: { ...game.state!, mid_game_attach: true } }, true)).toBeNull();
  });

  it('retains the precise Undo target across duplicate presses', async () => {
    const invoke = vi.fn()
      .mockResolvedValueOnce({ created: true, bookmark: { id: 21, turn: 5 } })
      .mockResolvedValueOnce({ created: false, bookmark: { id: 21, turn: 5 } })
      .mockResolvedValueOnce({});
    vi.spyOn(tauri, 'invoke').mockImplementation((command, args) =>
      command === 'live_bookmark_write' ? invoke(command, args) : Promise.resolve(undefined as never));
    render(<TestControl />);
    const button = screen.getByRole('button', { name: 'Bookmark this moment' });
    fireEvent.click(button);
    fireEvent.click(button);
    await screen.findByText('Turn 5 already bookmarked');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByText('Bookmark removed');
    expect(invoke).toHaveBeenLastCalledWith('live_bookmark_write', { removeId: 21 });
  });

  it('retains the toast while hovered and dismisses two seconds after leaving', async () => {
    vi.spyOn(tauri, 'invoke').mockImplementation(async (command) =>
      (command === 'live_bookmark_write' ? { created: true, bookmark: { id: 4, turn: 5 } } : undefined) as never);
    render(<TestControl />);
    fireEvent.click(screen.getByRole('button', { name: 'Bookmark this moment' }));
    const toast = (await screen.findByRole('status')).parentElement!;
    fireEvent.mouseEnter(toast);
    await new Promise((resolve) => setTimeout(resolve, 2100));
    expect(screen.getByRole('status')).toBeTruthy();
    fireEvent.mouseLeave(toast);
    await new Promise((resolve) => setTimeout(resolve, 2100));
    expect(screen.queryByRole('status')).toBeNull();
  }, 10000);

  it('does not offer Undo for an existing bookmark and reports failures', async () => {
    const invoke = vi.fn()
      .mockResolvedValueOnce({ created: false, bookmark: { id: 9, turn: 5 } })
      .mockRejectedValueOnce(new Error('offline'));
    vi.spyOn(tauri, 'invoke').mockImplementation((command, args) =>
      command === 'live_bookmark_write' ? invoke(command, args) : Promise.resolve(undefined as never));
    render(<TestControl />);
    const button = screen.getByRole('button', { name: 'Bookmark this moment' });
    fireEvent.click(button);
    await screen.findByText('Turn 5 already bookmarked');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    fireEvent.click(button);
    await screen.findByText('Bookmark failed');
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  });
});
