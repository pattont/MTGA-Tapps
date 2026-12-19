import { act, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckDetail, SnapshotFilters } from '../api';
import { fetchDeckDetail } from '../api';
import { deckNavItems } from '../nav';
import { markReturnSection } from '../returnSection';
import { DeckDetailPage } from './DeckDetailPage';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, fetchDeckDetail: vi.fn() };
});

const fetchDetail = vi.mocked(fetchDeckDetail);

const DETAIL = {
  deck_name: 'Boros Mouse',
  last_played: '2026-06-04T00:10:00',
  deck_visual: { card_id: 123, card_name: 'Mouse Mentor', type_category: 'Creature', image_url: null, source: 'local_metadata' },
  deck_export: { available: false, source_game_id: null, main_deck: [], sideboard: [], text: '' },
  sideboard: { matches: 0, game_one: { wins: 0, losses: 0, win_rate: null }, post_board: { wins: 0, losses: 0, win_rate: null }, boarded_in: [] },
  combat_profile: {
    deck_name: 'Boros Mouse',
    games: 2,
    wins: 1,
    losses: 1,
    win_rate: 50,
    avg_damage_dealt: 14.5,
    avg_damage_taken: 12,
    avg_attack_steps: 3,
    attackers_per_attack: 2.17,
    attackers_lost: 3,
    blockers_lost: 3,
    trade_ratio: 1,
    avg_life_gained: 2,
    avg_player_turns: 4.5,
    aggression_profile: 'Aggro',
  },
  summary: { games: 2, wins: 1, losses: 1, draws: 0, win_rate: 50 },
  profile: { avg_duration_seconds: 270, avg_turns: 9, avg_mulligans: 0.5, on_play_pct: 50 },
  composition: [],
  versions: [],
  mana_readiness: [],
  formats: [],
  card_performance: [],
  opening_hands: [],
  mulligans: [],
  recent: [],
  trend: [],
  opponent_colors: [],
  matchups: [
    {
      deck_name: 'Boros Mouse',
      opponent_deck: 'Lifegain',
      games: 2,
      wins: 1,
      losses: 1,
      win_rate: 50,
      g1_wins: 0,
      g1_losses: 0,
      later_wins: 0,
      later_losses: 0,
    },
  ],
  matchup_decks: [{ opponent_deck: 'Lifegain', colors: 'W', source: 'list' }],
} as unknown as DeckDetail;

describe('DeckDetailPage matchups', () => {
  beforeEach(() => {
    fetchDetail.mockResolvedValue(DETAIL);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 404 })),
    );
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '#');
  });

  async function renderPage(filters: SnapshotFilters = { days: 30 }, detail: DeckDetail = DETAIL) {
    fetchDetail.mockResolvedValue(detail);
    const rendered = render(<DeckDetailPage deckName="Boros Mouse" filters={filters} />);
    await act(async () => {
      await Promise.resolve();
    });
    await screen.findByRole('heading', { name: 'Matchups' });
    return rendered;
  }

  it('keeps the deck sections and sidebar in the same order', async () => {
    await renderPage();
    const order = [
      'deck-combat', 'deck-trend', 'deck-formats', 'deck-opponents',
      'deck-interaction', 'deck-cards', 'deck-versions', 'deck-mana-curve',
      'deck-lands', 'deck-mulligans', 'deck-draw-quality',
      'deck-turn-timing', 'deck-games',
    ];
    expect(screen.getByRole('heading', { name: 'Deck Overview' })).toBeInTheDocument();
    expect([...document.querySelectorAll('section.dashboard-section')].map(section => section.id)).toEqual(order);
    expect(deckNavItems.filter(item => !item.route).map(item => item.id)).toEqual(order);
  });

  it('has one Matchups section, and no Vs Opponent Colors section', async () => {
    await renderPage();
    const sections = [...document.querySelectorAll('section.dashboard-section')].map((section) => section.id);
    const opponents = sections.indexOf('deck-opponents');
    expect(opponents).toBeGreaterThanOrEqual(0);
    expect(sections[opponents - 1]).toBe('deck-formats');
    expect(sections).not.toContain('deck-matchups');
    expect(sections).not.toContain('deck-opponent-colors');
    expect(screen.getAllByRole('heading', { name: 'Matchups' })).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'Opponents' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Vs Opponent Colors' })).toBeNull();
    // The old ids still land inside it.
    for (const id of ['deck-matchups', 'deck-opponent-colors']) {
      expect(document.getElementById(id)?.closest('#deck-opponents')).not.toBeNull();
    }
  });

  it('lists one Matchups entry in the sidebar in place of the two', () => {
    const ids = deckNavItems.map((item) => item.id);
    expect(ids[ids.indexOf('deck-formats') + 1]).toBe('deck-opponents');
    expect(deckNavItems.find((item) => item.id === 'deck-opponents')?.label).toBe('Matchups');
    expect(ids).not.toContain('deck-matchups');
    expect(ids).not.toContain('deck-opponent-colors');
  });

  it('links an opponent deck to its page scoped to this deck', async () => {
    await renderPage({ days: 30 });
    const grid = screen.getByRole('table', { name: 'Record against opponent decks' });
    expect(within(grid).getByRole('link', { name: 'Lifegain' })).toHaveAttribute(
      'href',
      '#/matchup/Lifegain?deck=Boros+Mouse&days=30',
    );
  });

  it('lands on Matchups when Back returns from an opponent deck, an old id too', async () => {
    const scrolled: string[] = [];
    const scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this.id);
    });
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    try {
      markReturnSection('deck-opponents');
      const first = await renderPage();
      expect(scrolled).toEqual(['deck-opponents']);
      expect(window.history.state).toBeNull();
      first.unmount();
      // A mark left by the old Matchups section lands on the new one.
      markReturnSection('deck-matchups');
      await renderPage();
      expect(scrolled).toEqual(['deck-opponents', 'deck-opponents']);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('opens a Brawl deck with no constructed matchups on its Commanders view', async () => {
    localStorage.removeItem('tapps.deck.opponentsView');
    await renderPage({}, {
      ...DETAIL,
      matchups: [],
      matchup_decks: [],
      opponent_colors: [],
      faced_commanders: [
        { commander: 'Atraxa, Grand Unifier', colors: 'WUBG', games: 3, wins: 1, losses: 2, win_rate: 33.3 },
      ],
    } as unknown as DeckDetail);
    const views = screen.getByRole('group', { name: 'Matchups view' });
    expect(within(views).getByRole('button', { name: 'Commanders' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('table', { name: 'Record against opponent commanders with this deck' })).toHaveTextContent(
      'Atraxa, Grand Unifier',
    );
    expect(localStorage.getItem('tapps.deck.opponentsView')).toBeNull();
  });
});

function compositionRow(display_name: string, extra: Record<string, unknown> = {}) {
  return {
    display_name,
    type_category: 'Creature',
    copies: 0,
    games_in_deck: 2,
    games_seen: 1,
    games_seen_multiple: 0,
    times_seen: 1,
    seen_pct: 50,
    multiple_pct: 0,
    expected_seen: 1,
    seen_delta: 0,
    wins_when_seen: 1,
    losses_when_seen: 0,
    win_rate_when_seen: 100,
    wins_when_not_seen: 0,
    losses_when_not_seen: 1,
    win_rate_when_not_seen: 0,
    ...extra,
  };
}

describe('DeckDetailPage decklist changes', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 404 })),
    );
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '#');
  });

  const versions = [1, 2].map(version => ({
    version, games: 2, wins: 1, losses: 1, win_rate: 50,
    first_played: `2026-08-0${version}T09:00:00`, last_played: null,
    added: version === 2 ? ['1x Mouse Mentor'] : [], removed: [],
  }));

  it.each([0, 1])('omits the comparison with %i registered versions in view', async count => {
    fetchDetail.mockResolvedValue({ ...DETAIL, versions: versions.slice(0, count) });
    render(<DeckDetailPage deckName="Boros Mouse" filters={{}} />);
    await screen.findByRole('heading', { name: 'Decklist Changes' });
    expect(screen.queryByRole('combobox', { name: 'Compare Versions' })).toBeNull();
  });

  it('compares versions in the Decklist Changes table', async () => {
    fetchDetail.mockResolvedValue({ ...DETAIL, versions });
    render(<DeckDetailPage deckName="Boros Mouse" filters={{}} />);
    const heading = await screen.findByRole('heading', { name: 'Decklist Changes' });
    const section = within(heading.closest('section')!);
    const table = section.getByRole('table', { name: 'Deck versions' });
    expect(section.getByRole('combobox', { name: 'Compare Versions' })).toBeVisible();
    expect(section.getByText('+1 Mouse Mentor')).toBeVisible();
    expect(table).toContainElement(section.getByText('+1 Mouse Mentor'));
    expect(deckNavItems.some(item => item.label === 'Compare Versions')).toBe(false);
  });

  it('lists a card cut from the deck, never one only boarded in for games 2 and 3', async () => {
    fetchDetail.mockResolvedValue({
      ...DETAIL,
      deck_export: {
        available: true,
        source_game_id: 'game-1',
        main_deck: [{ display_name: 'Mouse Mentor', type_category: 'Creature', quantity: 4 }],
        sideboard: [],
        text: 'Deck\n4 Mouse Mentor',
      },
      composition: [
        compositionRow('Mouse Mentor', { copies: 4 }),
        compositionRow('Retired Lantern'),
        compositionRow('Harbor Warden', { post_board_only: true }),
      ],
    } as unknown as DeckDetail);
    render(<DeckDetailPage deckName="Boros Mouse" filters={{}} />);
    await act(async () => {
      await Promise.resolve();
    });
    const cut = await screen.findByRole('table', { name: 'Cards cut from the current list' });
    expect(cut).toHaveTextContent('Retired Lantern');
    expect(cut).not.toHaveTextContent('Harbor Warden');
    expect(cut).not.toHaveTextContent('Mouse Mentor');
    expect(
      screen.getByText(/Sideboard swaps stay with the original version/),
    ).toBeInTheDocument();
  });
});

describe('DeckDetailPage mana curve', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 404 })),
    );
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '#');
  });

  it('uses the newest main deck and the payload’s costs, leaving the sideboard out', async () => {
    fetchDetail.mockResolvedValue({
      ...DETAIL,
      deck_export: {
        available: true,
        source_game_id: 'game-1',
        main_deck: [
          { display_name: 'Mouse Mentor', type_category: 'Creature', quantity: 4 },
          { display_name: 'Quick Spark', type_category: 'Instant', quantity: 2 },
          { display_name: 'Mountain', type_category: 'Land', quantity: 6 },
        ],
        sideboard: [{ display_name: 'Big Answer', type_category: 'Sorcery', quantity: 3 }],
        text: 'Deck\n4 Mouse Mentor\n2 Quick Spark\n6 Mountain\n\nSideboard\n3 Big Answer',
      },
      card_mana: {
        'Mouse Mentor': { mana_cost: '{1}{R}', mana_value: 2 },
        'Quick Spark': { mana_cost: '{R}', mana_value: 1 },
        'Big Answer': { mana_cost: '{4}{W}', mana_value: 5 },
      },
    } as unknown as DeckDetail);
    render(<DeckDetailPage deckName="Boros Mouse" filters={{}} />);
    await act(async () => {
      await Promise.resolve();
    });
    await screen.findByRole('heading', { name: 'Mana Curve' });
    const items = within(screen.getByRole('list', { name: 'Mana curve' })).getAllByRole('listitem');
    expect(items[1]).toHaveTextContent('1 mana: 2 cards (0 creatures, 2 other)');
    expect(items[2]).toHaveTextContent('2 mana: 4 cards (4 creatures, 0 other)');
    expect(items[5]).toHaveTextContent('5 mana: no cards');
    expect(screen.getByText('Lands').parentElement).toHaveTextContent('6 of 12');
  });

  it('says so when the deck has no list', async () => {
    fetchDetail.mockResolvedValue(DETAIL);
    render(<DeckDetailPage deckName="Boros Mouse" filters={{}} />);
    await act(async () => {
      await Promise.resolve();
    });
    await screen.findByRole('heading', { name: 'Mana Curve' });
    expect(screen.getByText('No deck list recorded for this deck yet.')).toBeInTheDocument();
  });
});
