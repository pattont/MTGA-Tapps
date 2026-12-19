import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnnamedGames } from './UnnamedGames';

const query = 'since=2026-12-01&until=2026-12-15&raw_format=Ladder';
const game = {
  game_id: 'game-1', started_at: '2026-12-08T21:00:00', deck: 'My Deck',
  format: 'Ladder', format_label: 'Standard (Ranked)', outcome: 'loss',
  colors: 'UR', cards: ['Opt', 'Shock'], editable: true,
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function stub(games = [game], fail = false) {
  let list = [...games];
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === `/api/personal-meta/unnamed?${query}`) return json({ games: list });
    if (path === '/api/deck-types?format=Ladder') return json({ types: ['Spells'] });
    if (path === '/api/deck-renames') return json({ used_types: ['Wizards'] });
    if (path === '/api/game/deck-name' && init?.method === 'POST') {
      if (fail) return json({ error: 'Tracker busy' }, 503);
      const body = JSON.parse(String(init.body)) as { game_id: string };
      list = list.filter((row) => row.game_id !== body.game_id);
      return json({ name: 'Izzet Non-Meta' });
    }
    return json({}, 404);
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); };
});

afterEach(() => vi.unstubAllGlobals());

describe('UnnamedGames', () => {
  it('reads the exact scope, shows evidence and saves a name to the match, then refreshes the same dialog', async () => {
    const fetcher = stub();
    const onChanged = vi.fn();
    const user = userEvent.setup();
    render(<UnnamedGames query={query} onClose={vi.fn()} onChanged={onChanged} returnFocus={null} />);
    const dialog = screen.getByRole('dialog', { name: 'Unnamed opponent decks' });
    expect(await within(dialog).findByText('My Deck')).toBeInTheDocument();
    expect(within(dialog).getByText('Izzet')).toBeInTheDocument();
    expect(within(dialog).getByText('Opt')).toBeInTheDocument();
    expect(within(dialog).getByText('Loss')).toBeInTheDocument();
    const link = within(dialog).getByRole('link', { name: /Game details/ });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('href', '#/game/game-1');
    await user.click(within(dialog).getByRole('button', { name: 'Name deck' }));
    expect(within(dialog).getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByRole('button', { name: 'Red' })).toHaveAttribute('aria-pressed', 'true');
    expect(await within(dialog).findByRole('button', { name: 'Spells' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Non-Meta' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save name' }));
    expect(await within(dialog).findByText('There are no unnamed games in this period.')).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledWith('/api/game/deck-name', expect.objectContaining({ body: '{"game_id":"game-1","colors":"UR","type":"Non-Meta"}' }));
    expect(fetcher.mock.calls.filter(([path]) => path === `/api/personal-meta/unnamed?${query}`)).toHaveLength(2);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByText('Saved Izzet Non-Meta for the match.')).toBeInTheDocument();
  });

  it('paginates and clamps the final page after saving its only game', async () => {
    const rows = Array.from({ length: 9 }, (_, i) => ({ ...game, game_id: `game-${i}`, deck: `Deck ${i}` }));
    stub(rows);
    const user = userEvent.setup();
    render(<UnnamedGames query={query} onClose={vi.fn()} onChanged={vi.fn()} returnFocus={null} />);
    expect(await screen.findByText('Deck 0')).toBeInTheDocument();
    expect(screen.queryByText('Deck 8')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Deck 8')).toBeInTheDocument();
    expect(screen.queryByText('Deck 0')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Name deck' }));
    await user.click(screen.getByRole('button', { name: 'Non-Meta' }));
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText('Deck 0')).toBeInTheDocument();
    expect(screen.queryByText('Deck 8')).toBeNull();
  });

  it('keeps edits after failure and offers no edit button for a noneditable game', async () => {
    stub([game, { ...game, game_id: 'game-2', deck: 'Read-only deck', editable: false }], true);
    const user = userEvent.setup();
    const onChanged = vi.fn();
    render(<UnnamedGames query={query} onClose={vi.fn()} onChanged={onChanged} returnFocus={null} />);
    expect(await screen.findByText('Read-only deck')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Name deck' })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Name deck' }));
    await user.type(screen.getByRole('textbox', { name: 'Type' }), 'Storm');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Tracker busy');
    expect(screen.getByRole('textbox', { name: 'Type' })).toHaveValue('Storm');
    expect(onChanged).not.toHaveBeenCalled();
  });
});
