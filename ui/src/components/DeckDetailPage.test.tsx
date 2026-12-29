import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

  it('keeps actions in the banner without an empty filter row when filters are unavailable', async () => {
    const { container } = await renderPage();
    const actions = screen.getByRole('group', { name: 'Deck actions' });
    expect(container.querySelector('.deck-banner')).toContainElement(actions);
    expect(within(actions).getByRole('button', { name: 'Copy Deck List' })).toBeDisabled();
    expect(container.querySelector('.filter-bar')).toBeNull();
  });

  it('keeps the deck colors directly after the deck name', async () => {
    await renderPage({}, { ...DETAIL, deck_colors: 'WR' });
    const name = screen.getByRole('heading', { name: 'Boros Mouse' });
    expect(name.nextElementSibling).toBe(screen.getByRole('img', { name: 'Colors: W, R' }));
  });

  it('previews the signature card from its name and banner, leaving the backdrop decorative', async () => {
    const user = userEvent.setup();
    const { container } = await renderPage({}, {
      ...DETAIL,
      deck_visual: { ...DETAIL.deck_visual, image_url: '/art.jpg' },
    });
    expect(container.querySelector('.deck-art-backdrop')).toHaveAttribute('aria-hidden', 'true');
    const line = screen.getByText('Signature card:');
    expect(line).not.toHaveClass('card-preview-trigger');
    const name = within(line).getByText('Mouse Mentor');
    expect(name).toHaveClass('card-link', 'card-preview-trigger');
    for (const trigger of [
      name,
      screen.getByRole('img', { name: 'Preview Mouse Mentor' }),
    ]) {
      await user.hover(trigger);
      expect(await screen.findByRole('tooltip')).toHaveAttribute('data-card-name', 'Mouse Mentor');
      await user.unhover(trigger);
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    }
  });

  it('keeps the deck sections and sidebar in the same order', async () => {
    await renderPage();
    const order = [
      'deck-combat', 'deck-trend', 'deck-mana-curve', 'deck-interaction',
      'deck-mulligans', 'deck-draw-quality', 'deck-turn-timing',
      'deck-opponents', 'deck-cards', 'deck-versions', 'deck-lands',
      'deck-formats', 'deck-games',
    ];
    expect(screen.getByRole('heading', { name: 'Deck Overview' })).toBeInTheDocument();
    expect(screen.getByText('Playstyle')).toBeInTheDocument();
    expect([...document.querySelectorAll('section.dashboard-section')].map(section => section.id)).toEqual(order);
    expect(deckNavItems.filter(item => !item.route).map(item => item.id)).toEqual(order);
  });

  it('shows Overview format shares and keeps the deck and date filters in game links', async () => {
    await renderPage({ days: 30 }, { ...DETAIL, formats: [{
      format_label: 'Standard Best-of-1 (Ranked)', raw_formats: 'Ladder', games: 2, wins: 1,
      losses: 1, win_rate: 50, duration_seconds: 240, timed_games: 1,
    }] });
    const formats = within(document.getElementById('deck-formats')!);
    const toggle = within(formats.getByRole('group', { name: 'Format share by' }));
    fireEvent.click(toggle.getByRole('button', { name: 'Time played' }));
    expect(toggle.getByRole('button', { name: 'Time played' })).toHaveAttribute('aria-pressed', 'true');
    const href = formats.getByRole('link', { name: /Standard/ }).getAttribute('href')!;
    const params = new URLSearchParams(href.split('?')[1]);
    expect(params.get('deck')).toBe('Boros Mouse');
    expect(params.get('days')).toBe('30');
    expect(params.get('queue')).toBe('Standard Best-of-1 (Ranked)');
  });

  it('compares per-game averages without exposing hidden draws or legacy damage', async () => {
    await renderPage({}, {
      ...DETAIL,
      interaction_profile: {
        games_tracked: 2,
        player: { attack_steps: 1.5, damage_dealt: 15, removal_played: 1, removal_drawn: 2 },
        opponent: { attack_steps: 3, damage_dealt: 20, removal_played: 0, removal_drawn: 7 },
      } as DeckDetail['interaction_profile'],
      turn_timing: {
        player: { avg_total_seconds: 120, avg_turn_seconds: 30, turns_timed: 8, games: 2 },
        opponent: { avg_total_seconds: 60, avg_turn_seconds: 15, turns_timed: 8, games: 2 },
      },
    });
    const combat = within(document.getElementById('deck-interaction')!);
    const attack = combat.getByText('Attack steps').closest('[role=row]')!;
    expect(attack.querySelector('.battle-meter span')).toHaveStyle({ width: '50%' });
    expect(combat.getByText('Damage dealt').closest('[role=row]')).toHaveTextContent('——');
    expect(combat.getByText('2 drawn')).toBeInTheDocument();
    expect(combat.queryByText('7 drawn')).not.toBeInTheDocument();
    fireEvent.click(combat.getByRole('checkbox', { name: 'Comparison bars' }));
    expect(attack.closest('.battle')).toHaveClass('plain');
    const timing = within(screen.getByRole('table', { name: 'Deck turn timing' }));
    expect(timing.getByRole('row', { name: 'You 2m 00s 30 sec' })).toBeInTheDocument();
    expect(timing.getByRole('row', { name: 'Opponent 1m 00s 15 sec' })).toBeInTheDocument();
  });

  it('groups the three comparisons and aligns land counts with their percentages', async () => {
    await renderPage({}, { ...DETAIL, land_profile: {
      deck_size: 60, lands: 24, classified_games: 2, normal_games: 2, flood_games: 0, screw_games: 0,
      avg_cards_drawn: 5, avg_lands_drawn: 2, lands_drawn_pct: 40,
      avg_cards_seen: 12, avg_lands_seen: 5, lands_seen_pct: 41.7,
      expected_lands_seen: 4.8, expected_land_pct: 40,
    } });
    expect([...document.querySelectorAll('.deck-consistency > section')].map(section => section.id)).toEqual([
      'deck-mulligans', 'deck-draw-quality', 'deck-turn-timing',
    ]);
    const quality = within(screen.getByRole('table', { name: 'Deck draw quality' }));
    expect(quality.getByRole('row', { name: 'Drawn 5 2 40%' })).toBeInTheDocument();
    expect(quality.getByRole('row', { name: 'Seen 12 5 41.7%' })).toBeInTheDocument();
    expect(quality.getByRole('row', { name: 'Expected lands 4.8 40%' })).toBeInTheDocument();
  });

  it('has one Matchups section, and no Vs Opponent Colors section', async () => {
    await renderPage();
    const sections = [...document.querySelectorAll('section.dashboard-section')].map((section) => section.id);
    const opponents = sections.indexOf('deck-opponents');
    expect(opponents).toBeGreaterThanOrEqual(0);
    expect(sections[opponents - 1]).toBe('deck-turn-timing');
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
    expect(ids[ids.indexOf('deck-turn-timing') + 1]).toBe('deck-opponents');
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
