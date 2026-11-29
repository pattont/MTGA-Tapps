import { act, render, screen } from '@testing-library/react';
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

  async function renderPage(filters: SnapshotFilters = { days: 30 }) {
    render(<DeckDetailPage deckName="Boros Mouse" filters={filters} />);
    await act(async () => {
      await Promise.resolve();
    });
    await screen.findByRole('heading', { name: 'Matchups' });
  }

  it('puts Vs Opponent Colors directly after Matchups', async () => {
    await renderPage();
    const sections = [...document.querySelectorAll('section.dashboard-section')].map((section) => section.id);
    const matchups = sections.indexOf('deck-matchups');
    expect(matchups).toBeGreaterThanOrEqual(0);
    expect(sections[matchups + 1]).toBe('deck-opponent-colors');
    expect(document.getElementById('deck-opponent-colors')).toHaveTextContent('Vs Opponent Colors');
  });

  it('lists Vs Colors directly after Matchups in the sidebar', () => {
    const ids = deckNavItems.map((item) => item.id);
    expect(ids[ids.indexOf('deck-matchups') + 1]).toBe('deck-opponent-colors');
  });

  it('links an opponent deck to its page scoped to this deck', async () => {
    await renderPage({ days: 30 });
    expect(screen.getByRole('link', { name: 'Lifegain' })).toHaveAttribute(
      'href',
      '#/matchup/Lifegain?deck=Boros+Mouse&days=30',
    );
  });

  it('lands on Matchups when Back returns from an opponent deck', async () => {
    const scrolled: string[] = [];
    const scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this.id);
    });
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    try {
      markReturnSection('deck-matchups');
      await renderPage();
      expect(scrolled).toEqual(['deck-matchups']);
      expect(window.history.state).toBeNull();
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });
});
