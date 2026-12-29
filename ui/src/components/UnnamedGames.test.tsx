import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnnamedGames } from './UnnamedGames';

const query = 'since=2026-12-01&until=2026-12-15&raw_format=Ladder';
const game = {
  game_id: 'game-1', started_at: '2026-12-08T21:00:00', deck: 'My Deck',
  format: 'Ladder', format_label: 'Standard (Ranked)', outcome: 'loss',
  colors: 'UR', cards: ['Opt', 'Shock', 'Island'], editable: true,
  card_types: { Opt: 'Instant', Shock: 'Instant', Island: 'Land' } as Record<string, string>,
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function stub(games = [game], fail = false, options: unknown = { types: ['Spells'] }) {
  let list = [...games];
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === `/api/personal-meta/unnamed?${query}`) return json({ games: list });
    if (path === '/api/deck-types?format=Ladder&by_color=1') return json(options);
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
  it('explains sparse records and shows all nine games on request, including games without cards', async () => {
    stub(Array.from({ length: 9 }, (_, i) => ({
      ...game, game_id: String(i), deck: `Deck ${i}`, cards: game.cards.slice(0, i % 3),
    })));
    const user = userEvent.setup();
    render(<UnnamedGames query={query} onClose={vi.fn()} onChanged={vi.fn()} returnFocus={null} />);
    expect(await screen.findByText(/All 9 games showed two or fewer distinct opponent cards each/)).toBeVisible();
    expect(screen.queryByRole('listitem')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show all games' }));
    expect(screen.getByText('9 of 9 unnamed games')).toBeVisible();
    expect(screen.getAllByText('No cards recorded')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Deck 8')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Name deck' })).toBeEnabled();
  });

  it('filters distinct cards strictly before paging and lets the user see every game', async () => {
    const fetcher = stub([
      { ...game, game_id: 'none', deck: 'Empty', cards: [] },
      { ...game, game_id: 'two', deck: 'Two', cards: ['Plains', 'Island'] },
      ...Array.from({ length: 8 }, (_, i) => ({ ...game, game_id: String(i), deck: `Deck ${i}` })),
      { ...game, deck: 'Long game', cards: [...game.cards, 'Consider', 'Bolt', 'Mountain', 'Brainstorm'] },
    ]);
    const user = userEvent.setup();
    render(<UnnamedGames query={query} onClose={vi.fn()} onChanged={vi.fn()} returnFocus={null} />);
    const cutoff = screen.getByRole('spinbutton', { name: /More than .* distinct cards seen/ });
    expect(cutoff).toHaveValue(2);
    expect(await screen.findByText('9 of 11 unnamed games')).toBeVisible();
    expect(screen.queryByText('Two')).toBeNull();
    expect(screen.getByText('Deck 7')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Brainstorm').parentElement).toHaveClass('card-preview-trigger');
    await user.clear(cutoff);
    await user.type(cutoff, '6');
    expect(screen.getByText('1 of 11 unnamed games')).toBeVisible();
    expect(screen.getByText(/7 cards/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    await user.clear(cutoff);
    await user.type(cutoff, '7');
    expect(screen.getByText(/No games match this filter/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Show all games' }));
    expect(screen.getByText('Empty')).toBeVisible();
    expect(screen.getByText('Two')).toBeVisible();
    expect(screen.getByText('Page 1 of 2')).toBeVisible();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('tints known types, keeps lands last and optionally excludes them from the cutoff', async () => {
    stub([game, {
      ...game, game_id: 'game-2', deck: 'Other deck', cards: ['Island', 'Opt', 'Bear', 'Unclassified'],
      card_types: { ...game.card_types, Bear: 'Creature' },
    }]);
    const user = userEvent.setup();
    render(<UnnamedGames query={query} onClose={vi.fn()} onChanged={vi.fn()} returnFocus={null} />);
    expect((await screen.findByText('Bear')).parentElement).toHaveClass('type-chip-creature');
    expect(screen.getByRole('img', { name: 'Creature' })).toBeVisible();
    expect(screen.getByText('Unclassified').parentElement).toHaveClass('type-chip-other');
    expect(screen.getByText('My Deck')).toBeVisible();
    await user.click(screen.getByRole('checkbox', { name: 'Exclude lands from count' }));
    expect(screen.queryByText('My Deck')).toBeNull();
    expect(screen.getByText(/3 cards without lands/)).toBeVisible();
    expect(screen.getByText('Opt').parentElement).toHaveClass('type-chip-instant');
    expect(screen.getByText('Island')).toHaveClass('type-chip-land');
    expect(screen.getByText('Island').parentElement).toHaveClass('unnamed-game-lands');
    expect(screen.getByRole('listitem').textContent).toMatch(/Bear.*Lands.*Island/);
  });

  it('suggests exact colors first, updates on toggle and searches outside the shortlist', async () => {
    const types = ['Artifacts', 'Midrange', 'Lifegain', 'Auras', 'Aggro', 'Control', 'Burn', 'Storm'];
    const fetcher = stub([{ ...game, colors: 'GB' }], false, {
      types, by_color: { W: ['Lifegain', 'Auras'], BG: ['Midrange'] },
    });
    const user = userEvent.setup();
    render(<UnnamedGames query={query} onClose={vi.fn()} onChanged={vi.fn()} returnFocus={null} />);
    await user.click(await screen.findByRole('button', { name: 'Name deck' }));
    const suggestions = within(screen.getByRole('group', { name: 'Type suggestions' }));
    const labels = () => suggestions.getAllByRole('button').map((button) => button.textContent);
    expect(await screen.findByText(/Suggested for Golgari/)).toBeVisible();
    expect(labels()).toEqual(['Midrange', 'Non-Meta', 'Show all 10']);
    await user.click(screen.getByRole('button', { name: 'Show all 10' }));
    expect(labels()).toEqual([
      'Aggro', 'Artifacts', 'Auras', 'Burn', 'Control', 'Lifegain',
      'Midrange', 'Non-Meta', 'Storm', 'Wizards', 'Show suggestions',
    ]);
    await user.click(screen.getByRole('button', { name: 'Show suggestions' }));
    expect(labels()).toEqual(['Midrange', 'Non-Meta', 'Show all 10']);
    for (const name of ['Green', 'Black', 'White']) await user.click(screen.getByRole('button', { name }));
    expect(labels()).toEqual(['Lifegain', 'Auras', 'Non-Meta', 'Show all 10']);
    const input = screen.getByRole('textbox', { name: 'Type' });
    await user.type(input, 'arti');
    expect(labels()).toContain('Artifacts');
    await user.clear(input);
    await user.click(screen.getByRole('button', { name: 'Auras' }));
    expect(screen.getByText('Mono-White Auras')).toBeVisible();
    expect(screen.getByRole('spinbutton')).toBeDisabled();
    expect(fetcher.mock.calls.filter(([path]) => path.startsWith('/api/deck-types'))).toHaveLength(1);
  });

  it('uses matching names on the page when the tracker only supplies a flat type list', async () => {
    stub();
    const user = userEvent.setup();
    const matchupDecks = [
      { opponent_deck: 'Izzet Wizards', colors: 'UR', type: 'Wizards', source: 'user' },
      { opponent_deck: 'Dimir Spells', colors: 'UB', type: 'Spells', source: 'list' },
    ];
    render(<UnnamedGames query={query} matchupDecks={matchupDecks} onClose={vi.fn()} onChanged={vi.fn()} returnFocus={null} />);
    await user.click(await screen.findByRole('button', { name: 'Name deck' }));
    expect(await screen.findByText(/Suggested for Izzet/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Wizards' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Spells' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show all 3' }));
    expect(screen.getByRole('button', { name: 'Spells' })).toBeVisible();
  });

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
    stub([...rows, { ...game, game_id: 'short', cards: [] }]);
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
    expect(screen.getByRole('status')).toHaveTextContent('8 of 9 unnamed games');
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
