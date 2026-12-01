import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchupDetail } from '../api';
import { fetchMatchupDetail, MatchupNotFoundError } from '../api';
import type { RenameDeckButtonProps } from './DeckRenameDialog';
import { matchupRouteHash, parseMatchupRoute, type MatchupRoute } from '../routes';
import { MatchupPage } from './MatchupPage';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, fetchMatchupDetail: vi.fn() };
});

// The dialog itself is DeckRenameDialog's to test: here a rename is one click.
const renamed = vi.hoisted(() => ({ to: 'Mono-Red Burn' }));
vi.mock('./DeckRenameDialog', () => ({
  RenameDeckButton: (props: RenameDeckButtonProps) => (
    <button type="button" onClick={() => props.onRenamed(renamed.to)}>
      {`Rename ${props.name} (${props.colors}, ${props.type ?? 'no type'}, ${props.format ?? 'no format'})`}
    </button>
  ),
}));

const fetchDetail = vi.mocked(fetchMatchupDetail);

function detail(overrides: Partial<MatchupDetail> = {}): MatchupDetail {
  return {
    opponent_deck: 'Mono-Red Aggro',
    group: null,
    colors: 'R',
    source: 'list',
    games: 4,
    wins: 3,
    losses: 1,
    win_rate: 75,
    last_faced: '2026-06-05T00:30:00',
    play: { wins: 1, losses: 1 },
    draw: { wins: 1, losses: 0 },
    ranked: { games: 4, wins: 3, losses: 1 },
    unranked: { games: 0, wins: 0, losses: 0 },
    bo1: { games: 4, wins: 3, losses: 1 },
    bo3: { games: 0, wins: 0, losses: 0 },
    game1: { games: 0, wins: 0, losses: 0 },
    game2: { games: 0, wins: 0, losses: 0 },
    game3: { games: 0, wins: 0, losses: 0 },
    bo3_matches: { matches: 0, wins: 0, losses: 0 },
    cards: [],
    recent: [],
    names: [{ name: 'Mono-Red Aggro', games: 4, colors: 'R', source: 'list', type: 'Aggro' }],
    decks: [{ deck_name: 'Boros Mouse', games: 4, wins: 3, losses: 1, win_rate: 75 }],
    ...overrides,
  };
}

const GROUP = detail({
  opponent_deck: 'Lifegain',
  group: 'Lifegain',
  names: [
    { name: 'Orzhov Lifegain', games: 3, colors: 'WB', source: 'rule', type: 'Lifegain' },
    { name: 'Mono-White Lifegain', games: 1, colors: 'W', source: 'user', type: 'Lifegain' },
  ],
});

function open(hash: string) {
  window.location.hash = hash;
  const route = parseMatchupRoute(hash) as MatchupRoute;
  return render(<MatchupPage route={route} />);
}

beforeEach(() => {
  fetchDetail.mockReset();
  window.scrollTo = vi.fn();
  renamed.to = 'Mono-Red Burn';
});

afterEach(() => {
  window.history.replaceState(null, '', '#');
});

describe('MatchupPage', () => {
  it('switches to the Sideboard guide by replacing its address', async () => {
    fetchDetail.mockResolvedValue(detail());
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<!DOCTYPE html>', { status: 404 })),
    );
    try {
      open(matchupRouteHash('Mono-Red Aggro', { filters: { days: 30 } }));
      const tabs = await screen.findByRole('navigation', { name: 'Matchup views' });
      const before = window.history.length;
      const sideboard = within(tabs).getByRole('link', { name: /Sideboard guide/ });
      expect(sideboard).toHaveAttribute('href', '#/matchup/Mono-Red%20Aggro?days=30&tab=sideboard');
      expect(within(tabs).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
      fireEvent.click(sideboard);
      await vi.waitFor(() => expect(window.location.hash).toBe('#/matchup/Mono-Red%20Aggro?days=30&tab=sideboard'));
      expect(window.history.length).toBe(before);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('still loads for a deck with a plan but no games against it', async () => {
    fetchDetail.mockRejectedValue(new MatchupNotFoundError('Mono-Red Aggro'));
    const plan = {
      own_deck: 'Old Deck',
      own_deck_id: null,
      opponent: 'Mono-Red Aggro',
      opponent_kind: 'group',
      side: 'any',
      note: 'Keep the plan.',
      base_main_count: 60,
      decklist_digest: null,
      created_at: '2026-06-01T00:00:00+00:00',
      updated_at: '2026-06-01T00:00:00+00:00',
      cards_in: [{ name: 'Duress', quantity: 1 }],
      cards_out: [],
    };
    const empty = { wins: 0, losses: 0 };
    const split = { play: empty, draw: empty, all: empty };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input, 'http://localhost');
        const body =
          url.pathname === '/api/sideboard-plans'
            ? { ready: true, plans: [plan] }
            : {
                opponent_deck: 'Mono-Red Aggro',
                group: null,
                names: ['Mono-Red Aggro'],
                plan_group: 'Mono-Red Aggro',
                deck: url.searchParams.get('deck'),
                deck_id: null,
                decks: [{ deck_name: 'Boros Mouse', games: 4, bo3_games: 0, last_played: null }],
                decklist: { main: [], sideboard: [], main_count: 60, digest: null },
                record: { game1: split, post: split, game2: empty, game3: empty, matches: empty },
                matches: [],
                swaps: [],
                bo3_matches: 0,
                post_games: 0,
                left_out: 0,
              };
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    try {
      open(matchupRouteHash('Mono-Red Aggro', { filters: { deck: 'Old Deck' }, tab: 'sideboard' }));
      expect(await screen.findByText('Keep the plan.')).toBeInTheDocument();
      // The header keeps its figures, empty for this deck.
      expect(screen.getByText('No games with this deck')).toBeInTheDocument();
      expect(screen.getAllByText('No games')).toHaveLength(2);
      expect((screen.getByLabelText('Your deck') as HTMLSelectElement).value).toBe('Old Deck');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows the Overview empty state for a deck with no games against it', async () => {
    fetchDetail.mockRejectedValue(new MatchupNotFoundError('Mono-Red Aggro'));
    open(matchupRouteHash('Mono-Red Aggro', { filters: { deck: 'Old Deck' } }));
    expect(await screen.findByText('No constructed games with Old Deck against Mono-Red Aggro in view.')).toBeInTheDocument();
    expect(screen.getByText('No games with this deck')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Matchup views' })).toBeInTheDocument();
  });

  it('opens on the Sideboard guide from its address; an older tracker says it has none', async () => {
    fetchDetail.mockResolvedValue(detail());
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<!DOCTYPE html>', { status: 404 })),
    );
    try {
      open(matchupRouteHash('Mono-Red Aggro', { tab: 'sideboard' }));
      expect(await screen.findByText(/This tracker has no Sideboard guide yet/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Sideboard guide/ })).toHaveAttribute('aria-current', 'page');
      // The Overview's panels are not drawn on the guide's tab.
      expect(screen.queryByRole('table', { name: 'Your decks against Mono-Red Aggro' })).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads the deck cold from its address and scrolls to the top', async () => {
    fetchDetail.mockResolvedValue(detail());
    open(matchupRouteHash('Mono-Red Aggro', { filters: { format: 'Ladder', days: 30 } }));
    expect(await screen.findByText('3–1 in 4 games', { selector: '.matchup-focus-total' })).toBeInTheDocument();
    expect(fetchDetail.mock.calls[0][0]).toBe('Mono-Red Aggro');
    expect(fetchDetail.mock.calls[0][1]).toEqual({ format: 'Ladder', days: 30 });
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(screen.getByRole('table', { name: 'Your decks against Mono-Red Aggro' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← Back to Matchups' })).toHaveAttribute('href', '#opponents');
  });

  it('reads a group cold by its name', async () => {
    fetchDetail.mockResolvedValue(GROUP);
    open(matchupRouteHash('Lifegain', { group: true }));
    expect(await screen.findByRole('list', { name: 'Names in this group' })).toBeInTheDocument();
    expect(fetchDetail.mock.calls[0][0]).toEqual({ group: 'Lifegain' });
  });

  it('offers Rename with the name’s colours, type and the page’s format', async () => {
    fetchDetail.mockResolvedValue(detail());
    open(matchupRouteHash('Mono-Red Aggro', { filters: { format: 'Ladder' } }));
    expect(await screen.findByRole('button', { name: 'Rename Mono-Red Aggro (R, Aggro, Ladder)' })).toBeInTheDocument();
  });

  it('replaces the address with the new name after a rename, adding no history entry', async () => {
    fetchDetail.mockResolvedValue(detail());
    open(matchupRouteHash('Mono-Red Aggro', { filters: { days: 30 } }));
    const rename = await screen.findByRole('button', { name: /^Rename Mono-Red Aggro/ });
    const before = window.history.length;
    const hashChanges: string[] = [];
    const onHashChange = () => hashChanges.push(window.location.hash);
    window.addEventListener('hashchange', onHashChange);
    try {
      fireEvent.click(rename);
      await vi.waitFor(() => expect(window.location.hash).toBe('#/matchup/Mono-Red%20Burn?days=30'));
      expect(window.history.length).toBe(before);
      await vi.waitFor(() => expect(hashChanges).toEqual(['#/matchup/Mono-Red%20Burn?days=30']));
    } finally {
      window.removeEventListener('hashchange', onHashChange);
    }
  });

  it('reads a group again after a rename and keeps its address', async () => {
    fetchDetail.mockResolvedValue(GROUP);
    const hash = matchupRouteHash('Lifegain', { group: true });
    open(hash);
    renamed.to = 'Orzhov Lifegain';
    const list = await screen.findByRole('list', { name: 'Names in this group' });
    // A name the player set has no Rename.
    expect(within(list).queryByRole('button', { name: /^Rename Mono-White Lifegain/ })).toBeNull();
    await act(async () => {
      fireEvent.click(within(list).getByRole('button', { name: /^Rename Orzhov Lifegain/ }));
    });
    expect(fetchDetail).toHaveBeenCalledTimes(2);
    expect(fetchDetail.mock.calls[1][0]).toEqual({ group: 'Lifegain' });
    expect(window.location.hash).toBe(hash);
  });

  it('follows the renamed name when the group is left with no games', async () => {
    fetchDetail.mockResolvedValueOnce(GROUP).mockRejectedValueOnce(new MatchupNotFoundError('Lifegain'));
    open(matchupRouteHash('Lifegain', { group: true, filters: { deck: 'Boros Mouse' } }));
    renamed.to = 'Orzhov Tokens';
    const list = await screen.findByRole('list', { name: 'Names in this group' });
    fireEvent.click(within(list).getByRole('button', { name: /^Rename Orzhov Lifegain/ }));
    await vi.waitFor(() => expect(window.location.hash).toBe('#/matchup/Orzhov%20Tokens?deck=Boros+Mouse'));
  });

  it('stays on its empty state for a group with no games, without a rename', async () => {
    fetchDetail.mockRejectedValue(new MatchupNotFoundError('Lifegain'));
    const hash = matchupRouteHash('Lifegain', { group: true });
    open(hash);
    expect(await screen.findByText('No constructed games against Lifegain in view.')).toBeInTheDocument();
    expect(window.location.hash).toBe(hash);
  });

  it('offers no Rename for an older tracker that sends no types', async () => {
    fetchDetail.mockResolvedValue(detail({ names: [{ name: 'Mono-Red Aggro', games: 4 }] }));
    open(matchupRouteHash('Mono-Red Aggro'));
    await screen.findByText('3–1 in 4 games', { selector: '.matchup-focus-total' });
    expect(screen.queryByRole('button', { name: /^Rename/ })).toBeNull();
  });
});
