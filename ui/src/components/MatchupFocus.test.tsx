import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchupDetail, MatchupRow, SnapshotFilters } from '../api';
import { fetchMatchupDetail, MatchupNotFoundError } from '../api';
import { formatDate, formatDateTime } from '../format';
import { MatchupFocus } from './MatchupFocus';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, fetchMatchupDetail: vi.fn() };
});

const fetchDetail = vi.mocked(fetchMatchupDetail);

function detail(overrides: Partial<MatchupDetail> = {}): MatchupDetail {
  return {
    opponent_deck: 'Lifegain',
    colors: 'W',
    source: 'list',
    games: 56,
    wins: 25,
    losses: 31,
    win_rate: (100 * 25) / 56,
    last_faced: '2026-11-23T20:15:00',
    play: { wins: 12, losses: 20 },
    draw: { wins: 13, losses: 11 },
    g1: { wins: 0, losses: 0 },
    later: { wins: 0, losses: 0 },
    cards: [
      { display_name: 'Hinterland Sanctifier', type_category: 'Creature', games: 44 },
      { display_name: "Ajani's Pridemate", type_category: 'Creature', games: 19 },
    ],
    recent: [
      {
        game_id: 'game-1',
        started_at: '2026-11-23T20:15:00',
        deck_name: 'Golgari Annex',
        outcome: 'win',
        went_first: 1,
        format_label: 'Standard Best-of-1 (Ranked)',
      },
      {
        game_id: 'game-2',
        started_at: '2026-11-22T19:00:00',
        deck_name: 'Mono Black Skellies',
        outcome: 'loss',
        went_first: 0,
        format_label: 'Standard Best-of-1 (Ranked)',
      },
      {
        game_id: 'game-3',
        started_at: '2026-11-21T18:00:00',
        deck_name: 'Azorius Artifacts',
        outcome: 'loss',
        went_first: null,
        format_label: 'Standard Best-of-1 (Ranked)',
      },
    ],
    ...overrides,
  };
}

function ownRow(deck: string, wins: number, losses: number, games = wins + losses): MatchupRow {
  return {
    deck_name: deck,
    opponent_deck: 'Lifegain',
    games,
    wins,
    losses,
    win_rate: wins + losses ? (100 * wins) / (wins + losses) : null,
    g1_wins: 0,
    g1_losses: 0,
    later_wins: 0,
    later_losses: 0,
  };
}

const OWN_DECKS = [ownRow('Azorius Artifacts', 2, 2), ownRow('Mono Black Skellies', 2, 5), ownRow('Golgari Annex', 4, 2)];
const INFO = { opponent_deck: 'Lifegain', colors: 'W', source: 'list' };
const FILTERS: SnapshotFilters = {};

interface Deferred {
  resolve: (value: MatchupDetail) => void;
  reject: (error: unknown) => void;
}

/** Each call waits until the test settles it; the abort signal is ignored on purpose. */
function deferCalls(): Deferred[] {
  const calls: Deferred[] = [];
  fetchDetail.mockImplementation(
    () =>
      new Promise<MatchupDetail>((resolve, reject) => {
        calls.push({ resolve, reject });
      }),
  );
  return calls;
}

function renderFocus(props: Partial<Parameters<typeof MatchupFocus>[0]> = {}) {
  const onClose = vi.fn();
  const result = render(
    <MatchupFocus opponentDeck="Lifegain" info={INFO} ownDecks={OWN_DECKS} filters={FILTERS} onClose={onClose} {...props} />,
  );
  return { ...result, onClose };
}

async function renderLoaded(body: MatchupDetail = detail(), props: Partial<Parameters<typeof MatchupFocus>[0]> = {}) {
  fetchDetail.mockResolvedValue(body);
  const rendered = renderFocus(props);
  await screen.findByText(/in 56 games|in \d+ games?$/);
  return rendered;
}

function tile(label: string): HTMLElement {
  const heading = screen.getByText(label, { selector: '.matchup-focus-tile-label' });
  return heading.closest('.matchup-focus-tile') as HTMLElement;
}

beforeEach(() => {
  fetchDetail.mockReset();
});

afterEach(() => {
  sessionStorage.clear();
});

describe('MatchupFocus', () => {
  it('pages your decks with the simple pager, as befits a side box', async () => {
    const many = Array.from({ length: 12 }, (_, index) => ownRow(`Deck ${String(index + 1).padStart(2, '0')}`, 1, 0));
    await renderLoaded(detail(), { ownDecks: many });

    const pager = screen.getByRole('navigation', { name: 'Your decks against Lifegain pagination' });
    expect(within(pager).getByText('Page 1 of 2')).toBeInTheDocument();
    expect(within(pager).getByRole('button', { name: 'Next page' })).toBeInTheDocument();
    expect(within(pager).queryByRole('button', { name: 'First page' })).not.toBeInTheDocument();
    expect(within(pager).queryByRole('button', { name: 'Page 2' })).not.toBeInTheDocument();
  });

  it('goes back through the back link and the chip', async () => {
    const user = userEvent.setup();
    const { onClose } = await renderLoaded();

    const back = screen.getByRole('button', { name: 'All opponent decks' });
    expect(back).toHaveTextContent('← All opponent decks');
    await user.click(back);
    expect(onClose).toHaveBeenCalledTimes(1);

    expect(screen.getByText('vs Lifegain')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('takes keyboard focus from the grid control that opened it', () => {
    deferCalls();
    renderFocus();
    expect(screen.getByRole('button', { name: 'All opponent decks' })).toHaveFocus();
  });

  it('heads the view with the deck, its record and when it was last faced', async () => {
    await renderLoaded();
    const header = screen.getByRole('heading', { name: 'Lifegain' }).closest('.matchup-focus-header') as HTMLElement;
    expect(within(header).getByRole('img', { name: 'Colors: W' })).toBeInTheDocument();
    expect(within(header).getByText('Meta list')).toBeInTheDocument();
    expect(within(header).getByText(`Last faced ${formatDate('2026-11-23T20:15:00')}`)).toBeInTheDocument();
    expect(within(header).getByText('45%')).toBeInTheDocument();
    expect(within(header).getByText('25–31 in 56 games')).toBeInTheDocument();
  });

  it('always shows play and draw tiles and the Bo3 tiles only with Bo3 games', async () => {
    const { unmount } = await renderLoaded(detail({ play: { wins: 12, losses: 20 }, draw: { wins: 0, losses: 0 } }));
    expect(within(tile('On the play')).getByText('38%')).toBeInTheDocument();
    expect(within(tile('On the play')).getByText('12–20')).toBeInTheDocument();
    expect(within(tile('On the draw')).getByText('No games')).toBeInTheDocument();
    expect(screen.queryByText('Game 1')).toBeNull();
    expect(screen.queryByText('Games 2–3')).toBeNull();
    unmount();

    await renderLoaded(detail({ g1: { wins: 1, losses: 0 }, later: { wins: 0, losses: 0 } }));
    const g1 = tile('Game 1');
    expect(within(g1).getByText('(100%)')).toHaveClass('low-sample');
    expect(within(g1).getByText('1–0')).toBeInTheDocument();
    expect(within(tile('Games 2–3')).getByText('No games')).toBeInTheDocument();
  });

  it('lists your decks against it, most games first, every column sorting', async () => {
    const user = userEvent.setup();
    await renderLoaded();
    expect(screen.getByRole('heading', { name: 'Your decks against it' })).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Your decks against Lifegain' });
    const deckNames = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getAllByRole('cell')[0].textContent);

    expect(deckNames()).toEqual(['Mono Black Skellies', 'Golgari Annex', 'Azorius Artifacts']);
    const skellies = within(table).getAllByRole('row')[1];
    expect(within(skellies).getByRole('link', { name: 'Mono Black Skellies' })).toBeInTheDocument();
    expect(within(skellies).getByText('7')).toBeInTheDocument();
    expect(within(skellies).getByText('2–5')).toBeInTheDocument();
    expect(within(skellies).getByText('29%')).toBeInTheDocument();
    // Four decided games: the rate is faint and bracketed.
    expect(within(within(table).getAllByRole('row')[3]).getByText('(50%)')).toHaveClass('low-sample');

    await user.click(within(table).getByRole('button', { name: /Win rate/ }));
    expect(deckNames()).toEqual(['Mono Black Skellies', 'Azorius Artifacts', 'Golgari Annex']);
    await user.click(within(table).getByRole('button', { name: /Record/ }));
    expect(deckNames()).toEqual(['Mono Black Skellies', 'Azorius Artifacts', 'Golgari Annex']);
    await user.click(within(table).getByRole('button', { name: /Your deck/ }));
    expect(deckNames()).toEqual(['Azorius Artifacts', 'Golgari Annex', 'Mono Black Skellies']);
    await user.click(within(table).getByRole('button', { name: /Games/ }));
    expect(deckNames()).toEqual(['Azorius Artifacts', 'Golgari Annex', 'Mono Black Skellies']);
    await user.click(within(table).getByRole('button', { name: /Games/ }));
    expect(deckNames()).toEqual(['Mono Black Skellies', 'Golgari Annex', 'Azorius Artifacts']);
  });

  it('leaves out your decks without ownDecks (the deck page)', async () => {
    await renderLoaded(detail(), { ownDecks: undefined });
    expect(screen.queryByRole('heading', { name: 'Your decks against it' })).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('lists what they played as N of M games', async () => {
    await renderLoaded();
    const list = screen.getByRole('list', { name: 'What they played against you' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByRole('link', { name: 'Hinterland Sanctifier' })).toBeInTheDocument();
    expect(within(items[0]).getByText('Creature')).toBeInTheDocument();
    expect(within(items[0]).getByText('44 of 56 games')).toBeInTheDocument();
    expect(within(items[1]).getByText('19 of 56 games')).toBeInTheDocument();
  });

  it('says when the card list waits for more games', async () => {
    await renderLoaded(detail({ games: 2, wins: 1, losses: 1, cards: [] }));
    expect(screen.getByText('Shown after 3 games against this deck.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'What they played against you' })).toBeNull();
  });

  it('says when a deck faced 3 times or more showed no nonland cards', async () => {
    await renderLoaded(detail({ games: 3, wins: 2, losses: 1, cards: [] }));
    expect(screen.getByText('No nonland cards seen yet.')).toBeInTheDocument();
    expect(screen.queryByText('Shown after 3 games against this deck.')).toBeNull();
  });

  it('links each latest game to its game page', async () => {
    await renderLoaded();
    const list = screen.getByRole('list', { name: 'Latest games' });
    const links = within(list).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '#/game/game-1',
      '#/game/game-2',
      '#/game/game-3',
    ]);
    expect(links[0]).toHaveTextContent('W');
    expect(within(links[0]).getByText('Win')).toBeInTheDocument();
    expect(links[0]).toHaveTextContent('Golgari Annex');
    expect(within(links[0]).getByText('Play')).toBeInTheDocument();
    expect(links[0]).toHaveTextContent(formatDateTime('2026-11-23T20:15:00'));
    expect(within(links[1]).getByText('Loss')).toBeInTheDocument();
    expect(within(links[1]).getByText('Draw')).toBeInTheDocument();
    expect(within(links[2]).queryByText('Play')).toBeNull();
    expect(within(links[2]).queryByText('Draw')).toBeNull();
  });

  it('shows the header from info and a loading line until the answer comes', async () => {
    const calls = deferCalls();
    renderFocus();
    expect(screen.getByRole('heading', { name: 'Lifegain' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Colors: W' })).toBeInTheDocument();
    expect(screen.getByText('Meta list')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');

    await act(async () => calls[0].resolve(detail()));
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.getByText('25–31 in 56 games')).toBeInTheDocument();
  });

  it('shows a failure and keeps the way back', async () => {
    const user = userEvent.setup();
    fetchDetail.mockRejectedValue(new Error('Dashboard API returned 500'));
    const { onClose } = renderFocus();
    expect(await screen.findByRole('alert')).toHaveTextContent('Dashboard API returned 500');
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'All opponent decks' }));
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('closes when the deck has no games in view', async () => {
    fetchDetail.mockRejectedValue(new MatchupNotFoundError('Lifegain'));
    const { onClose } = renderFocus();
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows only the way back after a 404 while the parent keeps it mounted', async () => {
    const user = userEvent.setup();
    fetchDetail.mockRejectedValue(new MatchupNotFoundError('Lifegain'));
    const { onClose } = renderFocus();
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Lifegain' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'All opponent decks' }));
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('closes once when new filters leave the deck with no games', async () => {
    const calls = deferCalls();
    const onClose = vi.fn();
    const { rerender } = render(<MatchupFocus opponentDeck="Lifegain" filters={{}} onClose={onClose} />);
    await act(async () => calls[0].resolve(detail()));
    rerender(<MatchupFocus opponentDeck="Lifegain" filters={{ days: 1 }} onClose={onClose} />);
    expect(fetchDetail).toHaveBeenCalledTimes(2);
    await act(async () => calls[1].reject(new MatchupNotFoundError('Lifegain')));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('neither refetches nor blanks the view for equal filters in a new object', async () => {
    fetchDetail.mockResolvedValue(detail());
    const onClose = vi.fn();
    const { rerender } = render(<MatchupFocus opponentDeck="Lifegain" filters={{ deck: 'Golgari Annex' }} onClose={onClose} />);
    await screen.findByText('25–31 in 56 games');
    rerender(<MatchupFocus opponentDeck="Lifegain" filters={{ deck: 'Golgari Annex' }} onClose={onClose} />);
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.getByText('25–31 in 56 games')).toBeInTheDocument();
    expect(fetchDetail).toHaveBeenCalledTimes(1);
  });

  it('aborts the earlier request and never shows its late answer when the deck changes', async () => {
    const calls = deferCalls();
    const onClose = vi.fn();
    const { rerender } = render(<MatchupFocus opponentDeck="Lifegain" filters={FILTERS} onClose={onClose} />);
    rerender(<MatchupFocus opponentDeck="Landfall" filters={FILTERS} onClose={onClose} />);

    expect(fetchDetail).toHaveBeenCalledTimes(2);
    expect(fetchDetail.mock.calls[0][0]).toEqual(['Lifegain']);
    expect(fetchDetail.mock.calls[0][2]?.aborted).toBe(true);
    expect(fetchDetail.mock.calls[1][0]).toEqual(['Landfall']);
    expect(fetchDetail.mock.calls[1][2]?.aborted).toBe(false);

    await act(async () => calls[1].resolve(detail({ opponent_deck: 'Landfall', games: 9, wins: 4, losses: 5 })));
    await act(async () => calls[0].resolve(detail()));
    expect(screen.getByRole('heading', { name: 'Landfall' })).toBeInTheDocument();
    expect(screen.getByText('4–5 in 9 games')).toBeInTheDocument();
    expect(screen.queryByText('25–31 in 56 games')).toBeNull();
  });

  it('aborts the earlier request when the filters change', async () => {
    const calls = deferCalls();
    const onClose = vi.fn();
    const { rerender } = render(<MatchupFocus opponentDeck="Lifegain" filters={{}} onClose={onClose} />);
    const narrowed: SnapshotFilters = { days: 7 };
    rerender(<MatchupFocus opponentDeck="Lifegain" filters={narrowed} onClose={onClose} />);

    expect(fetchDetail).toHaveBeenCalledTimes(2);
    expect(fetchDetail.mock.calls[0][2]?.aborted).toBe(true);
    expect(fetchDetail.mock.calls[1][1]).toBe(narrowed);

    await act(async () => calls[1].resolve(detail({ games: 3, wins: 2, losses: 1 })));
    // A late 404 for the old filters must not close the newer view.
    await act(async () => calls[0].reject(new MatchupNotFoundError('Lifegain')));
    expect(screen.getByText('2–1 in 3 games')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  describe('a group of names', () => {
    const NAMES = ['Mono-White Lifegain', 'Orzhov Lifegain'];
    const GROUP_INFO = { opponent_deck: 'Lifegain', colors: 'W', source: '' };
    const groupDetail = () =>
      detail({
        opponent_deck: 'Mono-White Lifegain',
        source: 'rule',
        names: [
          { name: 'Mono-White Lifegain', games: 40 },
          { name: 'Orzhov Lifegain', games: 16 },
        ],
      });

    it('requests every name of the group', async () => {
      await renderLoaded(groupDetail(), { names: NAMES, info: GROUP_INFO });
      expect(fetchDetail).toHaveBeenCalledTimes(1);
      expect(fetchDetail.mock.calls[0][0]).toEqual(NAMES);
      expect(fetchDetail.mock.calls[0][1]).toBe(FILTERS);
    });

    it('lists the names in the group with their games, under the group name', async () => {
      await renderLoaded(groupDetail(), { names: NAMES, info: GROUP_INFO });
      expect(screen.getByRole('heading', { name: 'Lifegain' })).toBeInTheDocument();
      const list = screen.getByRole('list', { name: 'Names in this group' });
      const items = within(list).getAllByRole('listitem');
      expect(items.map((item) => item.textContent)).toEqual(['Mono-White Lifegain40 games', 'Orzhov Lifegain16 games']);
      // Mixed sources: no name tag for the group.
      const header = screen.getByRole('heading', { name: 'Lifegain' }).closest('.matchup-focus-header') as HTMLElement;
      expect(within(header).queryByText('Archetype')).toBeNull();
    });

    it('puts the name action beside each listed name', async () => {
      const action = vi.fn((name: string, games: number) => <button type="button">{`Rename ${name} (${games})`}</button>);
      await renderLoaded(groupDetail(), { names: NAMES, info: GROUP_INFO, renderNameAction: action });
      const list = screen.getByRole('list', { name: 'Names in this group' });
      expect(within(list).getByRole('button', { name: 'Rename Mono-White Lifegain (40)' })).toBeInTheDocument();
      expect(within(list).getByRole('button', { name: 'Rename Orzhov Lifegain (16)' })).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: /^Rename/ })).toHaveLength(2);
    });

    it('requests again when the names change', async () => {
      fetchDetail.mockResolvedValue(groupDetail());
      const onClose = vi.fn();
      const { rerender } = render(<MatchupFocus opponentDeck="Lifegain" names={NAMES} filters={FILTERS} onClose={onClose} />);
      rerender(<MatchupFocus opponentDeck="Lifegain" names={[...NAMES]} filters={FILTERS} onClose={onClose} />);
      expect(fetchDetail).toHaveBeenCalledTimes(1);
      rerender(<MatchupFocus opponentDeck="Lifegain" names={NAMES.slice(0, 1)} filters={FILTERS} onClose={onClose} />);
      expect(fetchDetail).toHaveBeenCalledTimes(2);
      expect(fetchDetail.mock.calls[1][0]).toEqual(['Mono-White Lifegain']);
      await screen.findByText('25–31 in 56 games');
    });
  });

  describe('one name', () => {
    it('shows no names list, and puts the name action beside the name', async () => {
      const action = vi.fn((name: string, games: number) => <button type="button">{`Rename ${name} (${games})`}</button>);
      await renderLoaded(detail({ names: [{ name: 'Lifegain', games: 56 }] }), { renderNameAction: action });
      expect(screen.queryByRole('list', { name: 'Names in this group' })).toBeNull();
      const header = screen.getByRole('heading', { name: 'Lifegain' }).closest('.matchup-focus-header') as HTMLElement;
      expect(within(header).getByRole('button', { name: 'Rename Lifegain (56)' })).toBeInTheDocument();
      expect(action).toHaveBeenLastCalledWith('Lifegain', 56);
    });

    it('still offers the action with an older tracker that sends no names', async () => {
      const action = vi.fn((name: string, games: number) => <button type="button">{`Rename ${name} (${games})`}</button>);
      await renderLoaded(detail(), { renderNameAction: action });
      expect(screen.getByRole('button', { name: 'Rename Lifegain (56)' })).toBeInTheDocument();
    });

    it('shows a user name tag as Yours', async () => {
      await renderLoaded(detail({ source: 'user' }));
      const header = screen.getByRole('heading', { name: 'Lifegain' }).closest('.matchup-focus-header') as HTMLElement;
      expect(within(header).getByText('Yours')).toBeInTheDocument();
    });
  });
});
