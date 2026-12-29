import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import App from './App';
import { makeSampleStream } from './replay/fixtures/sampleStream';
import { cardRouteHash, gameRouteHash, matchupRouteHash, replayRouteHash } from './routes';

/**
 * The newest Overview request. Card-image lookups (Scryfall) go through the
 * same fetch and can land after it, so "the last call" alone is flaky.
 */
function lastSnapshotUrl(fetchMock: { mock: { calls: unknown[][] } }): string | undefined {
  return fetchMock.mock.calls
    .map((call) => String(call[0]))
    .filter((url) => url.startsWith('/api/snapshot'))
    .at(-1);
}

// No WebGL under jsdom: the replay canvas becomes a plain div and R3F hooks are inert.
vi.mock('@react-three/fiber', () => ({
  Canvas: ({ className }: { className?: string; children?: ReactNode }) => (
    <div className={className} data-testid="replay-canvas" />
  ),
  useFrame: () => undefined,
  useThree: () => undefined,
}));

/** Now as the tracker stores it: local time without a zone. */
function localNow(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}

const snapshot = {
  summary: { games: 2, wins: 1, losses: 1, draws: 0, win_rate: 50 },
  decks: [
    {
      deck_name: 'Boros Mouse',
      games: 2,
      wins: 1,
      losses: 1,
      win_rate: 50,
      deck_visual: {
        card_id: 123,
        card_name: 'Mouse Mentor',
        type_category: 'Creature',
        image_url: null,
        source: 'local_metadata',
      },
    },
  ],
  formats: [
    { format_label: 'Standard Best-of-1 (Unranked)', raw_formats: 'Play, Unknown', games: 2, wins: 1, losses: 1, win_rate: 50 },
    { format_label: 'Midweek Magic', raw_formats: 'MWM_Brawl_20260623', games: 35, wins: 18, losses: 17, win_rate: 51.4 },
  ],
  midweek_formats: [{ format_label: 'Midweek Magic - Slow Start', raw_formats: 'MWM_SlowStart_20260602', games: 1, wins: 1, losses: 0, win_rate: 100 }],
  play_draw: [{ play_draw: 'On the play', games: 1, wins: 1, losses: 0, win_rate: 100 }],
  deck_play_draw: [{ deck_name: 'Boros Mouse', play_draw: 'On the play', games: 1, wins: 1, losses: 0, win_rate: 100 }],
  draw_quality: [
    {
      game_id: 'game-1',
      started_at: '2026-06-04T00:01:00',
      deck_name: 'Boros Mouse',
      outcome: 'win',
      cards_seen: 8,
      lands_seen: 3,
      land_seen_pct: 37.5,
      opening_cards: 7,
      known_draws: 1,
    },
    {
      game_id: 'game-2',
      started_at: '2026-06-04T00:10:00',
      deck_name: 'Boros Mouse',
      outcome: 'loss',
      cards_seen: 10,
      lands_seen: 7,
      land_seen_pct: 70.1,
      opening_cards: 7,
      known_draws: 3,
    },
  ],
  drawn_cards: [
    { display_name: 'Llanowar Elves', type_category: 'Creature', times_drawn: 1, games_seen: 1, pct_of_games: 50 },
  ],
  momentum: [{ split: 'After a win', games: 1, wins: 0, losses: 1, win_rate: 0, avg_mulligans: 1, on_play_pct: 0 }],
  combat_decks: [
    {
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
      aggression_profile: 'Aggro' as const,
    },
  ],
  schedule: {
    by_weekday: [
      { label: 'Thursday', weekday: 4, games: 2, wins: 1, losses: 1, win_rate: 50 },
    ],
    by_time_of_day: [
      { label: 'Late Night (10pm–5am)', bucket: 3, games: 2, wins: 1, losses: 1, win_rate: 50 },
    ],
  },
  fatigue: [{ bucket: 0, label: 'Games 1–4', games: 2, wins: 1, losses: 1, win_rate: 50 }],
  streaks: {
    games: 2,
    current: { kind: 'loss', length: 1 },
    longest_win: 1,
    longest_loss: 1,
  },
  outcome_reasons: [{ reason: 'opponent_conceded', wins: 1, losses: 0, games: 1 }],
  opener_lands: [{ lands: 1, label: '1 land', games: 1, wins: 1, losses: 0, win_rate: 100 }],
  opponent_threats: [
    {
      display_name: 'Graveyard Trespasser',
      type_category: 'Creature',
      games: 2,
      plays: 3,
      wins: 1,
      losses: 1,
      loss_rate: 50,
    },
  ],
  matchups: [
    {
      deck_name: 'Boros Mouse',
      opponent_deck: 'Dimir Midrange',
      games: 1,
      wins: 0,
      losses: 1,
      win_rate: 0,
      g1_wins: 0,
      g1_losses: 0,
      later_wins: 0,
      later_losses: 0,
    },
  ],
  mana_readiness: [
    {
      threshold: 2,
      label: '2 lands by turn 2',
      games: 2,
      on_time_games: 1,
      on_time_pct: 50,
      on_time_win_rate: 0,
      behind_games: 1,
      behind_win_rate: 100,
    },
  ],
  combat_split: [
    {
      split: 'Wins',
      games: 1,
      avg_damage_dealt: 20,
      avg_damage_taken: 6,
      avg_attack_steps: 4,
      avg_life_gained: 3,
      avg_cards_drawn: 9,
      avg_cards_denied: 1,
    },
    {
      split: 'Losses',
      games: 1,
      avg_damage_dealt: 9,
      avg_damage_taken: 18,
      avg_attack_steps: 2,
      avg_life_gained: 1,
      avg_cards_drawn: 10,
      avg_cards_denied: 5,
    },
  ],
  recent: [
    {
      game_id: 'game-2',
      started_at: '2026-06-04T00:10:00',
      deck_name: 'Boros Mouse',
      format_label: 'Standard Best-of-1',
      outcome: 'loss',
      mulligans: 1,
      duration_seconds: 300,
      total_turns: 10,
      flood_reasons: ['3 of 3 post-opening draws were lands'],
      is_flood: true,
      screw_reasons: [],
      is_screw: false,
      replay: { state: 'recorded', reason: null },
    },
  ],
  matches: [
    {
      match_id: 'match-1',
      started_at: '2026-06-04T00:01:00',
      raw_format: 'TraditionalLadder',
      format_label: 'Standard Best-of-3 (Ranked)',
      best_of: 3,
      deck_name: 'Boros Mouse',
      games: 3,
      wins: 2,
      losses: 1,
      record: '2-1',
      outcome: 'win',
    },
  ],
  days_played: [
    {
      day: '2026-06-04',
      first_game_at: '2026-06-04T00:00:00',
      last_game_at: '2026-06-04T00:15:00',
      duration_seconds: 900,
      games: 2,
      wins: 1,
      losses: 1,
      draws: 0,
      win_rate: 50,
    },
  ],
  trend: [
    { game_id: 'game-1', started_at: '2026-06-04T00:01:00', outcome: 'win' },
    { game_id: 'game-2', started_at: '2026-06-04T00:10:00', outcome: 'loss' },
    { game_id: 'game-3', started_at: '2026-06-04T00:20:00', outcome: 'win' },
    { game_id: 'game-4', started_at: '2026-06-04T00:30:00', outcome: 'win' },
    { game_id: 'game-5', started_at: '2026-06-04T00:40:00', outcome: 'loss' },
    { game_id: 'game-6', started_at: '2026-06-04T00:50:00', outcome: 'win' },
  ],
  rank_progress: [
    {
      id: 1,
      captured_at: '2026-06-04T00:05:01',
      season_ordinal: 91,
      rank_class: 'Platinum',
      rank_level: 3,
      rank_step: 4,
      rank_steps: 6,
      raw_step: 4,
      rank_score: 82,
      rank_label: 'Platinum 3 (4/6)',
      matches_won: 60,
      matches_lost: 43,
      mythic_percentile: null,
      mythic_rank: null,
      game_id: 'game-1',
      outcome: 'win',
      best_of: 1,
      deck_name: 'Boros Mouse',
    },
  ],
  filters: { deck: null, format: null, days: null },
  filter_options: {
    decks: ['Boros Mouse', 'Izzet Wizards'],
    formats: [
      { raw_format: 'Play', format_label: 'Standard Best-of-1' },
      { raw_format: 'MWM_Brawl_20260623', format_label: 'Midweek Magic - Brawl' },
    ],
  },
};

const deckDetail = {
  deck_name: 'Boros Mouse',
  last_played: '2026-06-04T00:10:00',
  deck_visual: {
    card_id: 123,
    card_name: 'Mouse Mentor',
    type_category: 'Creature',
    image_url: null,
    source: 'local_metadata',
  },
  deck_export: {
    available: true,
    source_game_id: 'game-1',
    main_deck: [
      { display_name: 'Mountain', quantity: 20, type_category: 'Land' },
      { display_name: 'Mouse Mentor', quantity: 4, type_category: 'Creature' },
    ],
    sideboard: [{ display_name: 'Duress', quantity: 1, type_category: 'Sorcery' }],
    text: 'About\nName Boros Mouse\n\nDeck\n20 Mountain\n4 Mouse Mentor\n\nSideboard\n1 Duress',
  },
  summary: { games: 2, wins: 1, losses: 1, draws: 0, win_rate: 50 },
  profile: { avg_duration_seconds: 270, avg_turns: 9, avg_mulligans: 0.5, on_play_pct: 50 },
  composition: [
    {
      display_name: 'Mouse Mentor',
      type_category: 'Creature',
      copies: 4,
      games_in_deck: 2,
      games_seen: 2,
      times_seen: 3,
      seen_pct: 100,
      expected_seen: 1.6,
      seen_delta: 1.4,
      wins_when_seen: 1,
      losses_when_seen: 1,
      win_rate_when_seen: 50,
      wins_when_not_seen: 0,
      losses_when_not_seen: 0,
      win_rate_when_not_seen: null,
    },
  ],
  versions: [
    {
      version: 1,
      first_played: '2026-06-04T00:01:00',
      last_played: '2026-06-04T00:01:00',
      games: 1,
      wins: 1,
      losses: 0,
      win_rate: 100,
      added: [],
      removed: [],
    },
    {
      version: 2,
      first_played: '2026-06-04T00:10:00',
      last_played: '2026-06-04T00:10:00',
      games: 1,
      wins: 0,
      losses: 1,
      win_rate: 0,
      added: ['2x Sheltered by Ghosts'],
      removed: ['2x Mouse Mentor'],
    },
  ],
  mana_readiness: [
    {
      threshold: 3,
      label: '3 lands by turn 3',
      games: 2,
      on_time_games: 2,
      on_time_pct: 100,
      on_time_win_rate: 50,
      behind_games: 0,
      behind_win_rate: null,
    },
  ],
  sideboard: {
    matches: 1,
    game_one: { wins: 1, losses: 0, win_rate: 100 },
    post_board: { wins: 0, losses: 1, win_rate: 0 },
    boarded_in: [{ display_name: 'Sheltered by Ghosts', copies: 2 }],
  },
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
    aggression_profile: 'Aggro' as const,
  },
  formats: [{ format_label: 'Standard Best-of-1 (Unranked)', raw_formats: 'Play, Unknown', games: 2, wins: 1, losses: 1, win_rate: 50 }],
  midweek_formats: [{ format_label: 'Midweek Magic - Slow Start', raw_formats: 'MWM_SlowStart_20260602', games: 1, wins: 1, losses: 0, win_rate: 100 }],
  card_performance: [
    {
      display_name: 'Mouse Mentor',
      type_category: 'Creature',
      games_seen: 2,
      times_played: 3,
      times_drawn: 1,
      wins_when_seen: 1,
      losses_when_seen: 1,
      win_rate_when_seen: 50,
    },
  ],
  opening_hands: [
    { display_name: 'Mountain', type_category: 'Land', games_in_opener: 2, wins: 1, losses: 1, win_rate: 50 },
  ],
  mulligans: [{ mulligans: 0, games: 1, wins: 1, losses: 0, win_rate: 100 }],
  recent: [
    {
      game_id: 'game-1',
      started_at: '2026-06-04T00:01:00',
      outcome: 'win',
      duration_seconds: 240,
      total_turns: 8,
      player_avg_turn_seconds: 30,
      opponent_avg_turn_seconds: 30,
      raw_format: 'Play',
      format_label: 'Standard Best-of-1',
      mulligans: 0,
      play_draw: 'On the play',
      replay: { state: 'reconstructed', reason: null },
    },
  ],
  trend: snapshot.trend,
};

const gameDetail = {
  game: {
    game_id: 'game-1',
    match_id: 'match-1',
    game_number: 1,
    started_at: '2026-06-04T00:01:00',
    ended_at: '2026-06-04T00:05:00',
    duration_seconds: 240,
    total_turns: 8,
    player_turns: 4,
    opponent_turns: 4,
    outcome: 'win',
    outcome_reason: 'opponent_conceded',
    raw_format: 'Play',
    format_label: 'Standard Best-of-1',
    best_of: 1,
    replay: { state: 'reconstructed', reason: null },
  },
  player: {
    role: 'player',
    deck_name: 'Boros Mouse',
    went_first: 1,
    mulligans: 0,
    opening_hand_size: 7,
    starting_life: 20,
    ending_life: 12,
  },
  opponent: {
    role: 'opponent',
    display_name: 'Opponent',
    starting_life: 20,
    ending_life: 0,
  },
  opening_hand: [{ display_name: 'Mountain', type_category: 'Land', hand_position: 1, copy_number: 1 }],
  drawn: [
    { display_name: 'Llanowar Elves', type_category: 'Creature', turn_number: 2, draw_position: 1, copy_number: 1 },
  ],
  draw_quality: {
    total_draws: 10,
    identified_draws: 9,
    land_draws: 7,
    land_draw_pct: 70,
    flood_reasons: ['7 of 10 post-opening draws were lands'],
    is_flood: true,
  },
  participant_stats: [
    {
      role: 'player',
      attack_steps: 4,
      attacking_creatures: 9,
      attackers_lost: 1,
      blocking_creatures: 2,
      blockers_lost: 3,
      damage_dealt: 20,
      damage_taken: 6,
      life_lost: 8,
      self_damage: 2,
      life_gained: 3,
      cards_played: 12,
      cards_drawn: 9,
      cards_discarded: 0,
      cards_milled: 0,
      cards_exiled: 1,
    },
    {
      role: 'opponent',
      attack_steps: 2,
      attacking_creatures: 3,
      attackers_lost: 3,
      blocking_creatures: 4,
      blockers_lost: 1,
      damage_dealt: 8,
      damage_taken: 18,
      life_lost: 20,
      self_damage: 2,
      life_gained: 0,
      cards_played: 10,
      cards_drawn: 8,
      cards_discarded: 1,
      cards_milled: 0,
      cards_exiled: 0,
    },
  ],
  turn_timing: {
    player: { total_seconds: 60, turns_timed: 2, avg_seconds: 30 },
    opponent: { total_seconds: 30, turns_timed: 1, avg_seconds: 30 },
  },
  turns: [
    {
      turn_number: 1,
      seat_id: 1,
      role: 'player',
      started_at: '2026-06-04T00:01:00',
      ended_at: '2026-06-04T00:01:40',
      duration_seconds: 40,
      timing_source: 'live',
    },
    {
      turn_number: 2,
      seat_id: 2,
      role: 'opponent',
      started_at: '2026-06-04T00:01:40',
      ended_at: '2026-06-04T00:02:10',
      duration_seconds: 30,
      timing_source: 'estimated_header_events',
    },
    {
      turn_number: 3,
      seat_id: 1,
      role: 'player',
      started_at: '2026-06-04T00:02:10',
      ended_at: '2026-06-04T00:02:30',
      duration_seconds: 20,
      timing_source: 'live',
    },
  ],
  cards_played: [{ display_name: 'Mouse Mentor', type_category: 'Creature', played_count: 2 }],
  opponent_cards: [
    {
      display_name: 'Graveyard Trespasser',
      type_category: 'Creature',
      played_count: 1,
      drawn_count: 0,
      discarded_count: 1,
      milled_count: 0,
      exiled_count: 1,
    },
  ],
  timeline: [
    {
      turn_number: 1,
      phase: 'beginning',
      step: 'upkeep',
      event_type: 'turn',
      actor_role: 'player',
      text: 'Turn 1 begins',
      text_segments: [{ kind: 'text', text: 'Turn 1 begins' }],
      player_life: 20,
      opponent_life: 20,
    },
    {
      turn_number: 4,
      phase: 'combat',
      step: 'damage',
      event_type: 'damage',
      actor_role: 'player',
      text: '[0:20] [Mouse Mentor (2/1)] attacked [Graveyard Trespasser (3/3)] [resolved] [you] [Skeleton Pirate]',
      text_segments: [
        { kind: 'text', text: '[0:20] [' },
        { kind: 'card', text: 'Mouse Mentor', card_name: 'Mouse Mentor', card_type: 'Creature' },
        { kind: 'text', text: ' (2/1)] attacked [' },
        {
          kind: 'card',
          text: 'Graveyard Trespasser',
          card_name: 'Graveyard Trespasser',
          card_type: 'Creature',
        },
        { kind: 'text', text: ' (3/3)] [resolved] [you] [Skeleton Pirate]' },
      ],
      player_life: 12,
      opponent_life: 0,
    },
  ],
  life_curve: [
    { turn_number: 1, player_life: 20, opponent_life: 20 },
    { turn_number: 4, player_life: 12, opponent_life: 0 },
  ],
};

const opponentDetail = {
  opponent_name: 'Opponent',
  summary: { games: 2, wins: 1, losses: 1, draws: 0, win_rate: 50 },
  games: [
    {
      game_id: 'game-2',
      started_at: '2026-06-04T00:10:00',
      outcome: 'loss',
      duration_seconds: 300,
      total_turns: 10,
      player_turns: 5,
      opponent_turns: 5,
      raw_format: 'Play',
      format_label: 'Standard Best-of-1 (Unranked)',
      best_of: 1,
      deck_name: 'Boros Mouse',
      play_draw: 'On the draw',
      player_final_life: 0,
      opponent_final_life: 7,
    },
    {
      game_id: 'game-1',
      started_at: '2026-06-04T00:01:00',
      outcome: 'win',
      duration_seconds: 240,
      total_turns: 8,
      player_turns: 4,
      opponent_turns: 4,
      raw_format: 'Play',
      format_label: 'Standard Best-of-1 (Unranked)',
      best_of: 1,
      deck_name: 'Boros Mouse',
      play_draw: 'On the play',
      player_final_life: 12,
      opponent_final_life: 0,
    },
  ],
};

const cardDetail = {
  card_name: 'Mouse Mentor',
  image_url: 'https://api.scryfall.com/cards/named?fuzzy=Mouse%20Mentor&format=image&version=art_crop',
  summary: { games_seen: 2, total_played: 3, wins: 1, losses: 1, win_rate: 50 },
  all_usage: {
    games_seen: 4,
    total_played: 6,
    player_games_seen: 2,
    player_played: 3,
    opponent_games_seen: 2,
    opponent_played: 3,
  },
  by_role: [
    { role: 'player', side_label: 'You', games_seen: 2, total_played: 3, wins: 1, losses: 1, win_rate: 50 },
    { role: 'opponent', side_label: 'Opponent', games_seen: 2, total_played: 3, wins: 1, losses: 1, win_rate: 50 },
  ],
  opponent_impact: { games: 2, plays: 3, wins: 1, losses: 1, win_rate: 50, loss_rate: 50 },
  by_deck: [
    { deck_name: 'Boros Mouse', games_seen: 2, total_played: 3, wins: 1, losses: 1, win_rate: 50 },
  ],
  opener_impact: { games_in_opener: 1, wins: 0, losses: 1, win_rate: 0, times_drawn: 1 },
};

describe('App', () => {
  beforeEach(() => {
    window.location.hash = '';
    window.scrollTo = vi.fn();
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders dashboard sections from the API and toggles theme', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(snapshot), { status: 200 })));
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();
    // This stub answers /api/update with the snapshot too: no update pill, no crash.
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/update', expect.anything()));
    expect(document.querySelector('.sidebar-update, .sidebar-update-slot, .sidebar-just-updated')).toBeNull();
    expect(screen.getByRole('link', { name: 'Tapps Tracker – Go to overview' })).toHaveAttribute(
      'href',
      '#overview',
    );
    expect(
      Array.from(document.querySelectorAll<HTMLImageElement>('.mana-pip')).map((image) =>
        image.getAttribute('src'),
      ),
    ).toEqual([
      '/icons/W.svg',
      '/icons/U.svg',
      '/icons/B.svg',
      '/icons/R.svg',
      '/icons/G.svg',
    ]);
    expect(screen.getByRole('heading', { name: 'Performance Overview' })).toBeInTheDocument();
    expect(screen.queryByText(/SQLite analytics/i)).not.toBeInTheDocument();
    expect(document.title).toBe('Tapps Tracker – Overview');
    expect(screen.getByText('50% WR · 1–1 · 2 games')).toBeInTheDocument();
    expect(screen.getAllByText('Boros Mouse').length).toBeGreaterThan(0);
    [
      ['Overview', '#overview'],
      ['Win Rate Trend', '#trend'],
      ['Recent Games', '#recent-games'],
      ['Decks', '#decks'],
      ['Formats', '#formats'],
      ['Days', '#days'],
    ].forEach(([label, href]) => {
      expect(screen.getByRole('link', { name: label })).toHaveAttribute('href', href);
    });

    [
      'Win Rate Trend',
      'Decks',
      'Formats',
      'Play / Draw',
      'Momentum',
      'Recent Games',
      'Days',
      'Games Into the Day',
    ].forEach((sectionName) => {
      expect(screen.getByRole('heading', { name: sectionName })).toBeInTheDocument();
    });
    expect(screen.getByRole('table', { name: 'Days played' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Session/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Draw quality by game' })).not.toBeInTheDocument();
    const dashboardNav = screen.getByRole('navigation', { name: 'Dashboard sections' });
    expect(within(dashboardNav).getAllByRole('link').slice(0, 4).map((link) => link.textContent)).toEqual([
      'Overview',
      'Win Rate Trend',
      'Ranked Progress',
      'Recent Games',
    ]);
    expect(
      Array.from(document.querySelectorAll<HTMLElement>('.dashboard-main > section[id]')).map(
        (section) => section.id,
      ),
    ).toEqual([
      'overview',
      'trend',
      'rank-progress',
      'recent-games',
      'decks',
      'opponents',
      'land-drops',
      'habits',
      'brawl',
      'formats',
      'days',
    ]);
    const opponentsSection = document.getElementById('opponents') as HTMLElement;
    expect(within(opponentsSection).getByRole('heading', { name: 'Matchups' })).toBeInTheDocument();
    expect(within(opponentsSection).getByRole('button', { name: 'Decks' })).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(opponentsSection).getByRole('table', { name: 'Record against opponent decks' }),
    ).toHaveTextContent('Dimir Midrange');
    expect(within(opponentsSection).getByRole('link', { name: /^Most faced: Dimir Midrange/ })).toHaveAttribute(
      'href',
      '#/matchup/Dimir%20Midrange',
    );
    expect(within(dashboardNav).getByRole('link', { name: 'Matchups' })).toHaveAttribute('href', '#opponents');
    expect(within(dashboardNav).queryByRole('link', { name: 'Opponents' })).not.toBeInTheDocument();
    // The app spells it "color" in what it shows.
    expect(within(opponentsSection).getByRole('button', { name: 'Colors' })).toBeVisible();
    expect(within(opponentsSection).getByRole('button', { name: 'Personal Meta' })).toBeVisible();
    expect(within(dashboardNav).queryByText('Personal Meta')).toBeNull();
    expect(opponentsSection.textContent).not.toMatch(/colour/i);
    await user.click(within(opponentsSection).getByRole('button', { name: 'People' }));
    expect(within(opponentsSection).getByRole('link', { name: 'All opponents →' })).toHaveAttribute('href', '#/opponents');
    expect(localStorage.setItem).toHaveBeenCalledWith('tapps.overview.opponentsView', 'people');
    const overviewSection = document.getElementById('overview');
    expect(overviewSection).not.toBeNull();
    expect(within(overviewSection as HTMLElement).getByRole('table', { name: 'Play and draw performance' })).toBeInTheDocument();
    expect(within(overviewSection as HTMLElement).getByRole('table', { name: 'Momentum splits' })).toBeInTheDocument();
    expect(within(dashboardNav).queryByRole('link', { name: 'Play / Draw' })).not.toBeInTheDocument();
    expect(within(dashboardNav).queryByRole('link', { name: 'Momentum' })).not.toBeInTheDocument();
    expect(within(dashboardNav).queryByRole('link', { name: 'Deck Play / Draw' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Midweek Magic/i)).not.toBeInTheDocument();

    const trendLink = within(dashboardNav).getByRole('link', { name: 'Win Rate Trend' });
    await user.click(trendLink);
    expect(trendLink).toHaveClass('active');
    const overviewLink = within(dashboardNav).getByRole('link', { name: 'Overview' });
    await user.click(overviewLink);
    expect(overviewLink).toHaveClass('active');
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, left: 0 });

    vi.mocked(window.scrollTo).mockClear();
    await user.click(
      screen.getByRole('link', { name: 'Tapps Tracker – Go to overview' }),
    );
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, left: 0 });

    // The topbar has a single sun/moon toggle; the gear links to Settings.
    await user.click(screen.getByRole('button', { name: 'Switch to light mode' }));
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'));
    expect(screen.getByRole('button', { name: 'Switch to dark mode' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '#/settings');
    // Stream Kit sits immediately before Settings.
    const topbarControls = Array.from(document.querySelectorAll('.topbar-actions .topbar-icon-link')).map(
      (node) => node.getAttribute('aria-label'),
    );
    expect(topbarControls).toEqual(['Switch to dark mode', 'Feedback', 'Stream Kit', 'Settings']);
    expect(screen.getByRole('link', { name: 'Stream Kit' })).toHaveAttribute('href', '#/stream-kit');
    // DB Health moved into Settings — it is no longer a sidebar entry.
    expect(screen.queryByRole('link', { name: 'DB Health' })).not.toBeInTheDocument();
    // About 0.5 s alone, but it is the file's first full App render plus four
    // user-event clicks, and with the replay suite running in parallel workers
    // it has crossed the 5 s default. Same assertions, more headroom.
  }, 15000);

  it('shows a previous ranked season directly from the Overview season dropdown', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (url: string) => {
      const season = url.includes('season=90') ? 90 : 91;
      const wins = season === 90 ? 5 : 4;
      return Response.json({
        ...snapshot,
        filter_options: { ...snapshot.filter_options, rank_seasons: [91, 90] },
        rank_progress: snapshot.rank_progress.map((row) => ({ ...row, season_ordinal: season })),
        ranked_season_summary: {
          season_ordinal: season,
          matches: 8,
          wins,
          losses: 8 - wins,
          win_rate: (wins / 8) * 100,
          longest_win: 3,
          longest_loss: 2,
        },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    const picker = await screen.findByRole('combobox', { name: 'Season' });
    await user.selectOptions(picker, '90');
    await screen.findByRole('figure', { name: 'Constructed rank progress for season 90' });
    expect(picker).toHaveValue('90');
    expect(lastSnapshotUrl(fetchMock)).toContain('season=90');
    expect(screen.getByRole('figure', { name: 'Constructed rank progress for season 90' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Season ranked record' })).toHaveTextContent('62.5%');
    expect(screen.queryByRole('button', { name: /preview season recap/i })).not.toBeInTheDocument();
  });

  it('links every deck mention to the deck detail page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(snapshot), { status: 200 })));
    render(<App />);

    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();
    // Decks table, Best Deck metric, and Recent Games.
    const deckLinks = screen.getAllByRole('link', { name: 'Boros Mouse' });
    expect(deckLinks.length).toBe(3);
    deckLinks.forEach((link) => {
      expect(link).toHaveAttribute('href', '#/deck/Boros%20Mouse');
    });
  });

  it('shows the teal Replay tile directly above Deck Finder in the sidebar', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(snapshot), { status: 200 })));
    render(<App />);
    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();

    const replayTile = screen.getByRole('link', { name: 'Replay Beta' });
    const deckFinderTile = screen.getByRole('link', { name: 'Deck Finder' });
    expect(replayTile).toHaveAttribute('href', '#/replay');
    expect(replayTile).toHaveAttribute('title', 'Watch replays of your games');
    expect(replayTile).toHaveClass('sidebar-replay', 'replay-wide-only');
    expect(replayTile.parentElement).toBe(deckFinderTile.parentElement);
    expect(replayTile.nextElementSibling).toBe(deckFinderTile);
    expect(replayTile.compareDocumentPosition(deckFinderTile) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(replayTile).not.toHaveClass('sidebar-replay-active');
    // Review is a tile of its own directly above Replay, not a gold entry in the section list.
    const reviewTile = screen.getByRole('link', { name: 'Review' });
    expect(reviewTile).toHaveAttribute('href', '#/review');
    expect(reviewTile).toHaveClass('sidebar-review');
    expect(reviewTile).not.toHaveClass('sidebar-review-active', 'nav-route');
    expect(reviewTile.nextElementSibling).toBe(replayTile);
    expect(within(screen.getByRole('navigation', { name: 'Dashboard sections' })).queryByRole('link', { name: 'Review' })).not.toBeInTheDocument();
  });

  it('routes #/replay to the replay list without loading Overview analytics', async () => {
    const games = {
      total: 2,
      games: [
        {
          game_id: 'game-9',
          match_id: 'm9',
          game_number: 1,
          started_at: '2026-06-05T10:00:00',
          deck_name: 'Boros Mouse',
          format_label: 'Standard Best-of-1',
          best_of: 1,
          outcome: 'win',
          mulligans: 0,
          duration_seconds: 300,
          total_turns: 9,
          flood_reasons: [],
          is_flood: false,
          opp_colors: 'UB',
          cards_seen: 16,
          lands_seen: 6,
          land_seen_pct: 37.5,
          replay: { state: 'recorded', reason: null },
        },
      ],
    };
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/games')) {
        return new Response(JSON.stringify(games), { status: 200 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    window.location.hash = '#/replay';
    render(<App />);

    // Generous timeouts: under full-suite load the first render of the list
    // (fetch stub -> state update) can exceed the 1 s findBy default.
    expect(await screen.findByRole('heading', { level: 2, name: 'Replay Beta' }, { timeout: 4000 })).toBeInTheDocument();
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/games'))).toBe(true), {
      timeout: 4000,
    });
    expect(await screen.findByRole('table', { name: 'Games to replay' }, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByText('Boros Mouse')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Replay Beta' })).toHaveClass('sidebar-replay-active');
    expect(screen.getByRole('link', { name: 'Deck Finder' })).not.toHaveClass('sidebar-deck-finder-active');
    // The Replay tile is the page's entry: the section list holds only the way back.
    expect(screen.queryByRole('link', { name: 'Recent games' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/snapshot'))).toBe(false);
    expect(document.title).toContain('Replay');
    window.location.hash = '';
  });

  it('opens Reset Tracker Data on its own page with only the way back in the sidebar', async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(
      async () => new Response(JSON.stringify(snapshot), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    window.location.hash = '#/reset';
    render(<App />);

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Reset Tracker Data' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'What gets deleted' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Back to dashboard/ })).toHaveAttribute('href', '#overview');
    expect(screen.queryByRole('link', { name: 'Findings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Findings' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/snapshot'))).toBe(false);
    expect(document.title).toContain('Reset Tracker Data');
    window.location.hash = '';
  });

  it('leaves the replay player instantly from the dashboard nav, while playing and after a seek', async () => {
    // Regression: on the replay player the sidebar keeps the dashboard's
    // section links, which only replaceState'd the hash (no hashchange), so
    // App never left the replay. No leave warning either: navigation is silent.
    const stream = makeSampleStream();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).startsWith('/api/replay')
          ? new Response(JSON.stringify(stream), { status: 200 })
          : new Response(JSON.stringify(snapshot), { status: 200 }),
      ),
    );
    const replace = vi.spyOn(window.history, 'replaceState');
    const confirm = vi.spyOn(window, 'confirm');
    window.location.hash = '#/replay/game-1';
    render(<App />);
    const nav = () => screen.getByRole('navigation', { name: 'Dashboard sections' });

    // 1. Leave while playing.
    await screen.findByRole('slider', { name: 'Replay position' }, { timeout: 4000 });
    fireEvent.keyDown(window, { key: ' ' });
    expect(screen.getByRole('button', { name: /Pause/ })).toBeInTheDocument();
    fireEvent.click(within(nav()).getByRole('link', { name: 'Overview' }));
    await waitFor(() => expect(window.location.hash).toBe('#overview'));
    await waitFor(() => expect(screen.queryByRole('slider', { name: 'Replay position' })).not.toBeInTheDocument());
    expect(await screen.findByRole('heading', { name: 'Recent Games' }, { timeout: 4000 })).toBeInTheDocument();

    // 2. Come back, seek (arms the debounced ?at= writer), leave before it fires.
    window.location.hash = '#/replay/game-1';
    await screen.findByRole('slider', { name: 'Replay position' }, { timeout: 4000 });
    fireEvent.keyDown(window, { key: 'End' });
    replace.mockClear();
    fireEvent.click(within(nav()).getByRole('link', { name: 'Recent Games' }));
    await waitFor(() => expect(screen.queryByRole('slider', { name: 'Replay position' })).not.toBeInTheDocument());
    // Past the 300 ms debounce: the hash the user chose sticks.
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(window.location.hash).toBe('#recent-games');
    expect(replace.mock.calls.some(([, , url]) => String(url).startsWith('#/replay'))).toBe(false);
    expect(screen.queryByTestId('replay-canvas')).not.toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
    window.location.hash = '';
  }, 15000);

  it('routes to the Deck Finder page and lists providers', async () => {
    const providers = [
      {
        key: 'stub',
        display_name: 'Stub Site',
        description: 'Fixture decks.',
        homepage: 'https://example.invalid/',
        format_options: ['bo1', 'bo3', 'any'],
        uses_source_picker: true,
        allow_all_sources: true,
        source_picker_title: 'Deck Source Endpoints',
        source_picker_all_label: 'all matching endpoints',
        creators: [],
      },
    ];
    const fetchMock = vi.fn(async (url: string) => {
      const target = String(url);
      if (target.startsWith('/api/deckfinder/providers')) {
        return new Response(JSON.stringify({ providers }), { status: 200 });
      }
      if (target.startsWith('/api/deckfinder/sources')) {
        return new Response(JSON.stringify({ sources: [] }), { status: 200 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();

    await act(async () => {
      window.location.hash = '#/deck-finder';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect(await screen.findByRole('heading', { name: 'Browse Decks' })).toBeInTheDocument();
    expect(await screen.findByText('Stub Site')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Surprise Me/ })).toBeInTheDocument();
    // The sidebar entry is now a route link, not a launch button.
    expect(screen.getByRole('link', { name: 'Deck Finder' })).toHaveAttribute('href', '#/deck-finder');
    // Navigating there highlights the tile, like Replay and Deck Manager.
    expect(screen.getByRole('link', { name: 'Deck Finder' })).toHaveClass('sidebar-deck-finder-active');
  });

  it('opens Deck Finder directly without loading Overview analytics', async () => {
    window.location.hash = '#/deck-finder';
    const fetchMock = vi.fn(async (url: string) => {
      const target = String(url);
      const payload = target.startsWith('/api/deckfinder/providers') ? { providers: [] } : {};
      return new Response(JSON.stringify(payload), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    // The route owns its loading state so the shared Suspense fallback
    // cannot delay the initial provider and balance requests.
    expect(screen.getByText('Loading Deck Finder…')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Browse Decks' })).toBeInTheDocument();
    expect(document.title).toBe('Tapps Tracker – Deck Finder');
    expect(fetchMock.mock.calls.map(([url]) => url).filter((url) => url.startsWith('/api/deckfinder/')).sort())
      .toEqual(['/api/deckfinder/inventory', '/api/deckfinder/providers']);
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/snapshot'))).toBe(false);
  });

  it('routes to the Opponents page with its own back-to-dashboard nav', async () => {
    const opponents = [
      {
        opponent_name: 'Streamer#11111',
        games: 4,
        wins: 3,
        losses: 1,
        win_rate: 75,
        first_played: '2026-06-01T10:00:00',
        last_played: '2026-08-20T22:00:00',
      },
    ];
    const fetchMock = vi.fn(async (url: string) => {
      const target = String(url);
      if (target.startsWith('/api/opponents')) {
        return new Response(JSON.stringify({ opponents, total: 1 }), { status: 200 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();

    await act(async () => {
      window.location.hash = '#/opponents';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect(await screen.findByRole('table', { name: 'All opponents faced' })).toBeInTheDocument();
    // Regression: this page fell through to the dashboard's section nav, so
    // the sidebar was full of anchors that scroll nowhere and there was no
    // way back. It must carry its own nav with a route back to the dashboard.
    const nav = screen.getByRole('navigation', { name: 'Dashboard sections' });
    expect(within(nav).getByRole('link', { name: 'Back to dashboard' })).toHaveAttribute(
      'href',
      '#opponents',
    );
    expect(within(nav).queryByRole('link', { name: 'Recent Games' })).not.toBeInTheDocument();
  });

  it('routes to the Live Scoreboard page and renders the live scoreboard', async () => {
    const live = {
      tracker: { state: 'live', updated_at: new Date().toISOString(), session_id: 'S1' },
      now: {
        in_game: true,
        match_id: 'M1',
        game_id: 'G9',
        live_bookmark: true,
        format: 'Standard Brawl',
        match_type: 'best_of_1',
        game_number: 1,
        player_name: 'Travis',
        opponent_name: 'Villain#12345',
        deck_name: 'Skellies',
        turn_number: 7,
        active_role: 'opponent',
        on_play: true,
        player_life: 18,
        opponent_life: 11,
        mulligans: 1,
        game_started_at: new Date().toISOString(),
        player_commanders: ['Wilhelt, the Rotcleaver'],
        opponent_commanders: ["Atraxa, Praetors' Voice"],
        commander_record: [{ commander: "Atraxa, Praetors' Voice", wins: 4, losses: 2 }],
      },
      today: {
        games: 3,
        wins: 2,
        losses: 1,
        draws: 0,
        win_rate: 66.7,
        play: { wins: 1, losses: 0 },
        draw: { wins: 1, losses: 1 },
      },
      games: [
        {
          id: 'S1:G8',
          // Local time, as the tracker writes it (Today's Games goes by the local date).
          started_at: localNow(),
          outcome: 'win',
          total_turns: 9,
          duration_seconds: 420,
          game_number: 1,
          format: 'Standard Brawl',
          best_of: 1,
          deck_name: 'Skellies',
          opponent_name: 'PastFoe',
        },
      ],
      events: [
        {
          id: 2,
          at: new Date().toISOString(),
          turn_number: 7,
          phase: null,
          step: null,
          event_type: 'cast',
          actor_role: 'opponent',
          text: 'Opponent: Casts Big Spell',
          text_segments: [{ kind: 'text', text: 'Opponent: Casts Big Spell' }],
          player_life: 18,
          opponent_life: 11,
        },
      ],
      seq: 2,
    };
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/live')) {
        return new Response(JSON.stringify(live), { status: 200 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();

    await act(async () => {
      window.location.hash = '#/live';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect(await screen.findByText('Villain#12345')).toBeInTheDocument();
    expect(screen.getByText('Turn 7 — Opponent')).toBeInTheDocument();
    expect(screen.getByText('Wilhelt, the Rotcleaver')).toBeInTheDocument();
    expect(screen.getByText('Casts Big Spell')).toBeInTheDocument();
    const filters = within(screen.getByRole('group', { name: 'Timeline filters' }));
    expect(filters.getByRole('searchbox')).toBeVisible();
    expect(filters.getByRole('button', { name: 'Bookmark now' })).toBeVisible();
    // The Today box: today's record.
    expect(screen.getByLabelText('2 wins, 1 losses')).toHaveTextContent('2–1');
    // Brawl: lifetime record against the opponent's commander.
    const commanderRecord = screen.getByText(/4–2 vs/).closest('.live-side-stat');
    expect(commanderRecord).toHaveTextContent("4–2 vs Atraxa, Praetors' Voice");
    // Finished game links to its game page.
    const gameLink = screen.getByRole('link', { name: /PastFoe/ });
    expect(gameLink.getAttribute('href')).toContain(`#/game/${encodeURIComponent('S1:G8')}`);
    // The dashboard sidebar gets the Live Scoreboard route entry.
    window.location.hash = '#overview';
  });

  it('keeps the previous game scoreboard on a fresh Live Scoreboard load between games', async () => {
    const live = {
      tracker: { state: 'idle', updated_at: new Date().toISOString(), session_id: 'S1' },
      now: {
        in_game: false,
        // Server-frozen final snapshot of the last game (survives page loads).
        last_game_frozen: true,
        match_id: 'M1',
        game_id: 'S1:G8',
        bookmarks: [{ id: 1, game_id: 'S1:G8', row_id: 2, step: 0, turn: 1, t: 8, note: null, created_at: localNow() }],
        format: 'Standard Best-of-1 (Unranked)',
        match_type: 'best_of_1',
        game_number: 1,
        player_name: 'Tapps',
        opponent_name: 'Villain#12345',
        deck_name: 'Skellies',
        turn_number: 7,
        active_role: 'player',
        on_play: true,
        player_life: 18,
        opponent_life: 19,
        mulligans: 0,
        game_started_at: new Date().toISOString(),
        player_commanders: [],
        opponent_commanders: [],
        player_lands: 3,
        opponent_lands: 2,
      },
      today: {
        games: 1,
        wins: 1,
        losses: 0,
        draws: 0,
        win_rate: 100,
        play: { wins: 0, losses: 0 },
        draw: { wins: 1, losses: 0 },
      },
      games: [
        {
          id: 'S1:G8',
          // Local time, as the tracker writes it (Today's Games goes by the local date).
          started_at: localNow(),
          outcome: 'win',
          outcome_reason: 'Opponent conceded',
          total_turns: 7,
          duration_seconds: 420,
          game_number: 1,
          format: 'Standard',
          best_of: 1,
          deck_name: 'Skellies',
          went_first: 0,
          is_screw: true,
          opponent_deck: 'Orzhov Lifegain',
          opponent_name: 'Villain#12345',
          replay: { state: 'recorded', reason: null },
        },
      ],
      events: [],
      seq: 0,
    };
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/live')) {
        return new Response(JSON.stringify(live), { status: 200 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();

    await act(async () => {
      window.location.hash = '#/live';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    // The frozen scoreboard renders (not the "Waiting for a match" panel),
    // with the result bar and the waiting pill beside the format.
    expect(await screen.findByText('Villain#12345')).toBeInTheDocument();
    const result = document.querySelector('.live-result') as HTMLElement;
    expect(result).toHaveTextContent('Win');
    expect(result).toHaveTextContent('Opponent conceded · 7 turns · 7m 00s');
    // A frozen game's marks stay accessible even when the feed has no events.
    const filters = within(screen.getByRole('group', { name: 'Timeline filters' }));
    expect(filters.getByRole('button', { name: 'Last game bookmarks (1)' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Bookmark now' })).toBeNull();
    // A teal Watch replay pill sits inside the result bar,
    // and the games list (today's) carries a replay icon per row.
    const chipReplay = within(result).getByRole('link', { name: 'Watch replay' });
    expect(chipReplay).toHaveClass('replay-link-button', 'replay-link-recorded');
    expect(chipReplay).toHaveAttribute('href', '#/replay/S1%3AG8?return=%23%2Flive');
    expect(chipReplay).toHaveTextContent('Watch replay');
    const todays = document.querySelector('.live-games') as HTMLElement;
    expect(within(todays).getByRole('link', { name: 'Watch replay' })).toHaveAttribute(
      'href',
      '#/replay/S1%3AG8?return=%23%2Flive',
    );
    const status = within(todays).getByText('Mana Screw');
    expect(status.previousElementSibling).toHaveTextContent('Skellies');
    expect(within(todays).getByText('Orzhov Lifegain')).toBeVisible();
    const tag = within(todays).getByTitle('On the draw');
    expect(tag).toHaveClass('badge-drawside');
    expect(tag.previousElementSibling).toHaveClass('live-game-outcome', 'badge-win');
    const rightChips = document.querySelector('.live-chips-right') as HTMLElement;
    const waitingChip = within(rightChips).getByText(/Waiting for next match…/);
    expect(waitingChip.previousElementSibling).toHaveTextContent('Std. BO1');
    // The blank waiting panel ("Last game: …") must not replace the scoreboard.
    expect(screen.queryByText(/Last game: Win with Skellies/)).not.toBeInTheDocument();
    window.location.hash = '#overview';
  });

  it('routes to the Settings page with Deck AI and creator sections', async () => {
    const settings = {
      tracker: {
        monitoring: '~/Library/Logs/Wizards Of The Coast/MTGA/Player.log',
        card_db: '~/S/MTGA/Raw_CardDatabase_test.mtga',
        log_db: '~/Repo/MTGA-Tapps/data/mtga_tracker.sqlite3',
        deck_ai: 'enabled — Google (Gemini) (gemini-3.5-flash-lite)',
        version: '0.5.8',
      },
      deck_ai: {
        enabled: true,
        provider: 'gemini',
        providers: [
          { key: 'openai', label: 'OpenAI (ChatGPT)', api_key: '', model: '', default_model: 'gpt-6-luna', models_url: 'https://developers.openai.com/api/docs/models' },
          { key: 'claude', label: 'Anthropic (Claude)', api_key: '', model: '', default_model: 'claude-haiku-5-5' },
          { key: 'gemini', label: 'Google (Gemini)', api_key: 'g-key', model: 'gemini-old', default_model: 'gemini-3.5-flash-lite', models_url: 'https://ai.google.dev/gemini-api/docs/models' },
          { key: 'grok', label: 'xAI (Grok)', api_key: '', model: '', default_model: 'grok-4.20-0309-non-reasoning', models_url: 'https://docs.x.ai/developers/models' },
        ],
      },
      deck_finder: {
        path: '/tmp/deckfinder_config.json',
        moxfield: [{ name: 'Ashlizzlle', short_name: 'Ash' }],
        aetherhub: [],
        tcgplayer: [],
        youtube: [{ name: 'Sloth', channel: 'https://www.youtube.com/@SlothMtg/videos', short_name: 'Sloth' }],
      },
      platform: { system: 'macos', collection_export: true },
      startup: {
        start_at_login: false,
        open_dashboard_on_launch: true,
        available: true,
        registered: false,
        error: null,
      },
      overlay: { enabled: false, available: true, running: false, binary: '/tmp/tapps-overlay', log: '/tmp/data/overlay.log', error: null },
    };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url) === '/api/settings/deck-ai/models') {
        const request = JSON.parse(String(init?.body));
        if (request.provider === 'openai') {
          return new Response(JSON.stringify({ error: 'OpenAI (ChatGPT) did not accept this API key.' }), { status: 400 });
        }
        return new Response(
          JSON.stringify({ models: [{ id: 'gemini-3-flash', label: 'Gemini 3 Flash' }] }),
          { status: 200 },
        );
      }
      if (String(url) === '/api/settings/startup') {
        const change = JSON.parse(String(init?.body));
        Object.assign(settings.startup, change, {
          registered: change.start_at_login ?? settings.startup.registered,
        });
        return new Response(JSON.stringify({ startup: settings.startup }), { status: 200 });
      }
      if (String(url) === '/api/settings/overlay') {
        const enabled = Boolean(JSON.parse(String(init?.body)).enabled);
        return new Response(
          JSON.stringify({ overlay: { ...settings.overlay, enabled, running: enabled } }),
          { status: 200 },
        );
      }
      if (String(url).startsWith('/api/settings')) {
        return new Response(JSON.stringify(settings), { status: 200 });
      }
      if (String(url) === '/api/backup') {
        return new Response(
          JSON.stringify({
            folder: null,
            detected_folders: [],
            default_folder: '/tmp/data/backups',
            machine: 'Mac',
            install_id: 'abc',
            last_backup: null,
            last_restore: null,
            backups: [],
            local: { schema_version: 29, games: 12, newest_game_at: null, oldest_game_at: null, sessions: 3 },
            tracker_active: false,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();

    await act(async () => {
      window.location.hash = '#/settings';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect(await screen.findByRole('heading', { name: 'Deck AI' }, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Share options' })).toBeInTheDocument();
    const topbar = within(document.querySelector<HTMLElement>('.topbar')!);
    expect(topbar.getByRole('combobox', { name: 'Search settings' })).toBeVisible();
    expect(topbar.queryByRole('combobox', { name: 'Search by card or deck name' })).toBeNull();
    // Backup & restore sits under Your data, after the feature cards, and
    // asks for a folder before it can back up.
    const headings = screen.getAllByRole('heading').map((node) => node.textContent);
    expect(headings.indexOf('Deck AI')).toBeLessThan(headings.indexOf('Your data'));
    expect(headings.indexOf('Your data')).toBeLessThan(headings.indexOf('Backup & restore'));
    expect(await screen.findByText('never backed up')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeDisabled();
    // Records count calendar days: no session break to set.
    expect(screen.queryByLabelText('Start a new session')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Deck Finder Creators' })).toBeInTheDocument();
    expect(await screen.findByRole('switch', { name: 'Deck AI' })).toHaveAttribute('aria-checked', 'true');
    // Deck AI: the saved provider's models load into a dropdown, keeping the
    // saved model even when the provider no longer lists it.
    const provider = screen.getByLabelText('Provider') as HTMLSelectElement;
    expect(within(provider).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'OpenAI (ChatGPT)',
      'Anthropic (Claude)',
      // The provider whose key is saved says so: each keeps its own.
      'Google (Gemini) · key saved',
      'xAI (Grok)',
    ]);
    const modelSelect = (await screen.findByRole('option', { name: 'Gemini 3 Flash (gemini-3-flash)' }))
      .parentElement as HTMLSelectElement;
    expect(modelSelect.value).toBe('gemini-old');
    expect(within(modelSelect).getByRole('option', { name: 'gemini-old (not in your list)' })).toBeInTheDocument();
    expect(within(modelSelect).getByRole('option', { name: 'Default (gemini-3.5-flash-lite)' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: "Google (Gemini)'s model page" })).toHaveAttribute(
      'href',
      'https://ai.google.dev/gemini-api/docs/models',
    );
    // A key the provider rejects falls back to typing the model name.
    fireEvent.change(provider, { target: { value: 'openai' } });
    const openAiKey = screen.getByPlaceholderText('API key');
    fireEvent.change(openAiKey, { target: { value: 'sk-bad' } });
    fireEvent.blur(openAiKey);
    expect(await screen.findByText(/did not accept this API key\. Type a model name instead/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('gpt-6-luna')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: "OpenAI (ChatGPT)'s model page" })).toHaveAttribute(
      'href',
      'https://developers.openai.com/api/docs/models',
    );
    expect(screen.getByDisplayValue('Ashlizzlle | Ash')).toBeInTheDocument();
    expect(screen.getByDisplayValue('https://www.youtube.com/@SlothMtg/videos | Sloth')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('YouTube'), { target: { value: '@HelloGoodGame | HGG\n@SlothMtg | Sloth' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Creators' }));
    await waitFor(() => {
      const save = fetchMock.mock.calls.find(([url]) => String(url) === '/api/settings/deck-finder');
      expect(save).toBeDefined();
      expect(JSON.parse(String(save?.[1]?.body)).youtube).toEqual([
        { name: '@HelloGoodGame', short_name: 'HGG' },
        { name: '@SlothMtg', short_name: 'Sloth' },
      ]);
    });
    // Database Health is a small link in the Tracker card, not its own section.
    expect(screen.queryByRole('heading', { name: 'Database Health' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Database health' })).toHaveAttribute('href', '#/audit');
    // Collection export section renders on a supported platform.
    expect(
      screen.getByRole('heading', { name: 'Export MTGA Collection' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Moxfield \(\.csv\)/ })).toBeInTheDocument();
    // Startup sits immediately above the overlay and saves both switches independently.
    expect(screen.getByRole('heading', { name: 'Startup' })).toBeInTheDocument();
    expect(headings.indexOf('Startup')).toBeLessThan(headings.indexOf('In-game overlay'));
    expect(screen.getByLabelText('Start with macOS')).not.toBeChecked();
    expect(screen.getByLabelText('Open dashboard on launch')).toBeChecked();
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Start with macOS'));
    });
    expect(screen.getByLabelText('Start with macOS')).toBeChecked();
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Open dashboard on launch'));
    });
    expect(screen.getByLabelText('Open dashboard on launch')).not.toBeChecked();
    expect(screen.getByText(/Saved\. The change applies/)).toHaveClass(
      'backup-note-done',
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/settings/startup',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ start_at_login: true }) }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/settings/startup',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ open_dashboard_on_launch: false }),
      }),
    );
    // The in-game overlay toggle drives /api/settings/overlay and reflects the answer.
    expect(screen.getByRole('heading', { name: 'In-game overlay' })).toBeInTheDocument();
    const overlaySwitch = screen.getByRole('switch', { name: 'In-game overlay' });
    expect(overlaySwitch).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText(/^Nothing runs\./)).toBeInTheDocument();
    expect(screen.getByText('⌥⇧T')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(overlaySwitch);
    });
    await waitFor(() => expect(overlaySwitch).toHaveAttribute('aria-checked', 'true'));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/settings/overlay',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ enabled: true }) }),
    );
    // Appearance's Theme is the topbar toggle's state: either one moves both.
    const appearance = screen.getByRole('heading', { name: 'Appearance' }).closest('section') as HTMLElement;
    expect(within(appearance).getByRole('radio', { name: /^Dark/ })).toBeChecked();
    await act(async () => {
      fireEvent.click(within(appearance).getByRole('radio', { name: /^Light/ }));
    });
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.setItem).toHaveBeenCalledWith('mtga-dashboard-theme', 'light');
    expect(screen.getByRole('button', { name: 'Switch to dark mode' })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }));
    });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(within(appearance).getByRole('radio', { name: /^Dark/ })).toBeChecked();
    expect(within(appearance).getByRole('radio', { name: /^Light/ })).not.toBeChecked();
    await act(async () => {
      window.location.hash = '#overview';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(topbar.getByRole('combobox', { name: 'Search by card or deck name' })).toBeVisible();
    expect(topbar.queryByRole('combobox', { name: 'Search settings' })).toBeNull();
  });

  it('routes to the deck detail page and back to the dashboard', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/deck')) {
        return new Response(JSON.stringify(deckDetail), { status: 200 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Boros Mouse' }).length).toBeGreaterThan(0);

    await act(async () => {
      window.location.hash = '#/deck/Boros%20Mouse';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect((await screen.findAllByRole('heading', { name: 'Boros Mouse' }, { timeout: 4000 })).length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledWith('/api/deck?name=Boros+Mouse', expect.anything());
    expect(document.title).toBe('Tapps Tracker – Boros Mouse');
    ['Win Rate Trend', 'Deck List & Card Performance', 'Mulligans', 'Decklist Changes', 'Formats', 'Recent Games'].forEach(
      (sectionName) => {
        expect(screen.getByRole('heading', { name: sectionName })).toBeInTheDocument();
      },
    );
    expect(screen.getAllByText('Mouse Mentor').length).toBeGreaterThan(0);
    expect(screen.getByText('Signature card:')).toHaveTextContent('Signature card: Mouse Mentor');
    // Matchups and Vs Opponent Colors are one Matchups section, as on the Overview.
    expect(document.getElementById('deck-opponents')).toHaveTextContent('Matchups');
    expect(document.getElementById('deck-matchups')?.closest('#deck-opponents')).not.toBeNull();
    const lastPlayed = document.querySelector('.deck-last-played');
    expect(lastPlayed).toHaveTextContent(/^Last played .+ · .+ago$/);
    expect(lastPlayed?.querySelector('time')).toHaveAttribute('datetime', '2026-06-04T00:10:00');
    const deckListTable = screen.getByRole('table', { name: 'Deck list and card performance' });
    const sideboardTable = screen.getByRole('table', { name: 'Sideboard cards' });
    const mountainRow = within(deckListTable).getByRole('link', { name: 'Mountain' }).closest('tr');
    const mentorRow = within(deckListTable).getByRole('link', { name: 'Mouse Mentor' }).closest('tr');
    const duressRow = within(sideboardTable).getByRole('link', { name: 'Duress' }).closest('tr');
    expect(mountainRow).not.toBeNull();
    expect(mentorRow).not.toBeNull();
    expect(duressRow).not.toBeNull();
    // Sideboard cards live in their own table, not the main deck list.
    expect(within(deckListTable).queryByRole('link', { name: 'Duress' })).toBeNull();
    expect(within(mountainRow as HTMLElement).getAllByRole('cell')[0]).toHaveTextContent('20');
    expect(within(mentorRow as HTMLElement).getAllByRole('cell')[0]).toHaveTextContent('4');
    // The Mana column sits between Card and Type; Games Seen moved to cell 4.
    expect(within(deckListTable).getByRole('columnheader', { name: /Mana/ })).toBeInTheDocument();
    expect(within(mentorRow as HTMLElement).getAllByRole('cell')[4]).toHaveTextContent('2');
    expect(within(duressRow as HTMLElement).getAllByRole('cell')[0]).toHaveTextContent('1');
    expect(within(duressRow as HTMLElement).getAllByRole('cell')[4]).toHaveTextContent('0');
    // MTGA-style type counts over the decklist, plus per-table card totals.
    const typeCounts = screen.getByLabelText('Main deck card type counts');
    const typeBoxText = (label: string) =>
      within(typeCounts).getByText(label).closest('article')?.textContent ?? '';
    expect(typeBoxText('Creature')).toContain('4');
    expect(typeBoxText('Land')).toContain('20');
    expect(typeBoxText('Planeswalker')).toContain('0');
    // Totals render as a footer row inside each table: count under Count, then "Total".
    const deckTotalCells = within(deckListTable).getByText('Total').closest('tr');
    expect(within(deckTotalCells as HTMLElement).getAllByRole('cell')[0]).toHaveTextContent('24');
    const sideboardTotalCells = within(sideboardTable).getByText('Total').closest('tr');
    expect(within(sideboardTotalCells as HTMLElement).getAllByRole('cell')[0]).toHaveTextContent('1');

    const nav = screen.getByRole('navigation', { name: 'Dashboard sections' });
    expect(within(nav).getByRole('link', { name: 'Back to dashboard' })).toHaveAttribute('href', '#overview');
    ['Win Rate Trend', 'Deck List & Card Performance', 'Mulligans', 'Decklist Changes', 'Formats', 'Recent Games'].forEach(
      (label) => {
        expect(within(nav).getByRole('link', { name: label })).toBeInTheDocument();
      },
    );

    await act(async () => {
      window.location.hash = '#overview';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect(await screen.findByLabelText('Overview metrics')).toBeInTheDocument();
    expect(document.title).toBe('Tapps Tracker – Overview');
    expect(screen.queryByRole('heading', { name: 'Deck List & Card Performance' })).not.toBeInTheDocument();
  });

  it('copies an exact Arena deck export from deck detail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new Response(JSON.stringify(String(url).startsWith('/api/deck') ? deckDetail : snapshot), {
          status: 200,
        }),
      ),
    );
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    window.location.hash = '#/deck/Boros%20Mouse';
    render(<App />);

    const copy = await screen.findByRole('button', { name: 'Copy Deck List' });
    const actions = screen.getByRole('group', { name: 'Deck actions' });
    expect(document.querySelector('.deck-banner')).toContainElement(actions);
    expect(actions).toContainElement(copy);
    expect(screen.getByRole('group', { name: 'Dashboard filters' })).not.toContainElement(actions);
    // Share has the game page's Share look; the Deck Report is in its PDF tab now.
    const share = screen.getByRole('button', { name: 'Share' });
    expect(share).toHaveClass('deck-export-button', 'game-share-button');
    expect(share.nextElementSibling).toBe(copy);
    // Copy Deck List wears Deck Manager's orange, so gold is Share's alone.
    expect(copy).toHaveClass('deck-arena-copy-button');
    const buy = screen.getByRole('button', { name: 'Buy on Paper' });
    expect(copy.nextElementSibling).toBe(buy);
    expect(buy.closest('#deck-cards')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Deck Report' })).not.toBeInTheDocument();

    await user.click(copy);

    expect(writeText).toHaveBeenCalledWith(deckDetail.deck_export.text);
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('carries dashboard filters into deck links and deck detail fetches', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/deck')) {
        return new Response(JSON.stringify(deckDetail), { status: 200 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Format'), 'Play');
    await user.selectOptions(screen.getByLabelText('Period'), '30');
    await waitFor(() =>
      expect(lastSnapshotUrl(fetchMock)).toBe('/api/snapshot?format=Play&days=30&trend_days=30&chart_context=1'),
    );

    expect(screen.getAllByRole('link', { name: 'Boros Mouse' })[0]).toHaveAttribute(
      'href',
      '#/deck/Boros%20Mouse?format=Play&days=30',
    );

    await act(async () => {
      window.location.hash = '#/deck/Boros%20Mouse?format=Play&days=30';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect((await screen.findAllByRole('heading', { name: 'Boros Mouse' })).length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledWith('/api/deck?name=Boros+Mouse&format=Play&days=30', expect.anything());
    screen.getAllByRole('link', { name: 'Back to dashboard' }).forEach((link) => {
      expect(link).toHaveAttribute('href', '#overview?format=Play&days=30');
    });

    await act(async () => {
      window.location.hash = '#overview?format=Play&days=30';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    await waitFor(() =>
      expect(lastSnapshotUrl(fetchMock)).toBe('/api/snapshot?format=Play&days=30&trend_days=30&chart_context=1'),
    );
  });

  it('filters the deck table by text', async () => {
    const expandedSnapshot = {
      ...snapshot,
      decks: [
        ...snapshot.decks,
        {
          deck_name: 'Izzet Wizards',
          games: 1,
          wins: 1,
          losses: 0,
          win_rate: 100,
          deck_visual: {
            card_id: null,
            card_name: 'Slickshot Show-Off',
            type_category: 'Creature',
            image_url: null,
            source: 'local_metadata',
          },
        },
      ],
      drawn_cards: [
        ...snapshot.drawn_cards,
        { display_name: 'Slickshot Show-Off', type_category: 'Creature', times_drawn: 2, games_seen: 1, pct_of_games: 50 },
      ],
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(expandedSnapshot), { status: 200 })));
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search decks'), 'izzet');
    const deckTable = screen.getByRole('table', { name: 'Deck performance' });
    expect(within(deckTable).getByText('Izzet Wizards')).toBeInTheDocument();
    expect(within(deckTable).getByRole('button', { name: 'Playstyle' })).toBeInTheDocument();
    expect(within(deckTable).queryByText('Boros Mouse')).not.toBeInTheDocument();
    // No inventory seen yet -> no wildcard strip at all (never fake zeros).
    expect(screen.queryByRole('group', { name: 'Wildcards available' })).not.toBeInTheDocument();
  });

  it('shows wildcards available beside the deck search once Arena has restated the inventory', async () => {
    const withInventory = {
      ...snapshot,
      inventory: {
        captured_at: '2026-09-03T21:20:02',
        gems: 6675,
        gold: 6875,
        vault_progress: 825,
        wc_common: 297,
        wc_uncommon: 292,
        wc_rare: 63,
        wc_mythic: 9,
      },
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(withInventory), { status: 200 })));
    render(<App />);

    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();
    const strip = screen.getByRole('group', { name: 'Wildcards available' });
    expect(within(strip).getByLabelText('Common wildcards')).toHaveTextContent('297');
    expect(within(strip).getByLabelText('Uncommon wildcards')).toHaveTextContent('292');
    expect(within(strip).getByLabelText('Rare wildcards')).toHaveTextContent('63');
    expect(within(strip).getByLabelText('Mythic wildcards')).toHaveTextContent('9');
    // It lives in the Decks section's filter row, next to the search box.
    expect(strip.closest('.table-filter-row')).toBe(
      screen.getByLabelText('Search decks').closest('.table-filter-row'),
    );
  });

  it('sorts decks from the dropdown beside the search and remembers the choice', async () => {
    const deck = snapshot.decks[0];
    const sortSnapshot = {
      ...snapshot,
      decks: [
        { ...deck, deck_name: 'Cyan Tempo', games: 9, last_played: '2026-05-01T10:00:00' },
        { ...deck, deck_name: 'Azure Control', games: 3, last_played: '2026-06-03T10:00:00' },
        { ...deck, deck_name: 'Boros Mouse', games: 5, last_played: '2026-06-04T00:10:00' },
      ],
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(sortSnapshot), { status: 200 })));
    const user = userEvent.setup();
    render(<App />);

    const deckTable = await screen.findByRole('table', { name: 'Deck performance' });
    const deckOrder = () =>
      within(deckTable)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.querySelector('.deck-cell > div:last-child strong')?.textContent);
    const sortSelect = screen.getByLabelText('Sort decks');
    expect(sortSelect.closest('.table-filter-controls')).toBe(
      screen.getByLabelText('Search decks').closest('.table-filter-controls'),
    );
    expect(sortSelect).toHaveDisplayValue('Most played');
    expect(deckOrder()).toEqual(['Cyan Tempo', 'Boros Mouse', 'Azure Control']);
    // The color picker sits beside the sort menu and lists the decks' combinations.
    const colorPicker = screen.getByRole('button', { name: 'Deck colors: Any colors' });
    expect(colorPicker.closest('.table-filter-controls')).toBe(sortSelect.closest('.table-filter-controls'));
    expect(sortSelect.compareDocumentPosition(colorPicker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(colorPicker);
    const colorChoices = within(screen.getByRole('listbox', { name: 'Deck colors' })).getAllByRole('option');
    if (colorChoices.length > 1) {
      // Picking a combination keeps only its decks; Any colors brings them back.
      const decksOf = Number(/, (\d+) decks?$/.exec(colorChoices[1].getAttribute('aria-label') ?? '')?.[1]);
      await user.click(colorChoices[1]);
      expect(deckOrder()).toHaveLength(decksOf);
      await user.click(screen.getByRole('button', { name: /^Deck colors: / }));
      await user.click(within(screen.getByRole('listbox', { name: 'Deck colors' })).getByRole('option', { name: 'Any colors' }));
    } else {
      await user.keyboard('{Escape}');
    }
    expect(deckOrder()).toEqual(['Cyan Tempo', 'Boros Mouse', 'Azure Control']);

    await user.selectOptions(sortSelect, 'Recently played');
    expect(deckOrder()).toEqual(['Boros Mouse', 'Azure Control', 'Cyan Tempo']);
    expect(within(deckTable).getAllByText(/^Played /).length).toBe(3);
    expect(localStorage.setItem).toHaveBeenCalledWith(
      'tapps.overview.deckSort',
      JSON.stringify({ key: 'last_played', direction: 'desc' }),
    );

    await user.selectOptions(sortSelect, 'Name A–Z');
    expect(deckOrder()).toEqual(['Azure Control', 'Boros Mouse', 'Cyan Tempo']);
    expect(within(deckTable).queryByText(/^Played /)).not.toBeInTheDocument();

    // A header click drives the same sort and the dropdown follows it.
    await user.click(within(deckTable).getByRole('button', { name: /^Deck/ }));
    expect(sortSelect).toHaveDisplayValue('Name Z–A');
    expect(deckOrder()).toEqual(['Cyan Tempo', 'Boros Mouse', 'Azure Control']);
    await user.click(within(deckTable).getByRole('button', { name: /^Avg Turns/ }));
    expect(sortSelect).toHaveDisplayValue('Column: Avg Turns ↑');
  });

  it('restores the saved deck sort', async () => {
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key: string) =>
        key === 'tapps.overview.deckSort' ? JSON.stringify({ key: 'last_played', direction: 'desc' }) : null,
      ),
      setItem: vi.fn(),
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(snapshot), { status: 200 })));
    render(<App />);

    expect(await screen.findByLabelText('Sort decks')).toHaveDisplayValue('Recently played');
  });

  it('pages and searches the full deck history beyond one hundred decks', async () => {
    const pagedSnapshot = {
      ...snapshot,
      decks: Array.from({ length: 117 }, (_, index) => ({
        ...snapshot.decks[0],
        deck_name: `Deck ${String(index + 1).padStart(2, '0')}`,
        games: index + 1,
      })),
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(pagedSnapshot), { status: 200 })));
    const user = userEvent.setup();
    render(<App />);

    const deckTable = await screen.findByRole('table', { name: 'Deck performance' });
    expect(within(deckTable).getAllByRole('row')).toHaveLength(11);
    expect(within(deckTable).getByText('Deck 117')).toBeInTheDocument();
    expect(within(deckTable).queryByText('Deck 01')).not.toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Deck performance pagination' })).toBeInTheDocument();

    const pagination = screen.getByRole('navigation', { name: 'Deck performance pagination' });
    await user.click(within(pagination).getByRole('button', { name: 'Page 4' }));
    expect(within(deckTable).getByText('Deck 87')).toBeInTheDocument();
    await user.click(within(pagination).getByRole('button', { name: 'Last page' }));
    expect(within(deckTable).getAllByRole('row')).toHaveLength(8);
    expect(within(deckTable).getByText('Deck 01')).toBeInTheDocument();

    const minimum = screen.getByRole('combobox', { name: 'Minimum games' });
    expect(minimum).toHaveDisplayValue('All');
    await user.selectOptions(minimum, '50+');
    expect(within(deckTable).getByText('Deck 117')).toBeInTheDocument();
    expect(within(pagination).getByText('Showing 1-10 of 68')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View all decks/ })).toHaveAttribute('href', '#/decks?minGames=50');
    await user.type(screen.getByLabelText('Search decks'), 'Deck 01');
    expect(screen.getByText(/No decks match these filters/)).toBeInTheDocument();
    await user.selectOptions(minimum, 'All');
    expect(screen.getByText('Deck 01')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Search decks'));
    await user.type(screen.getByLabelText('Search decks'), 'Deck 117');
    const searched = screen.getByRole('table', { name: 'Deck performance' });
    expect(within(searched).getAllByRole('row')).toHaveLength(2);
    expect(within(searched).getByText('Deck 117')).toBeInTheDocument();
  });

  it('offers numbered pages and direct jumps through every day played', async () => {
    const daySnapshot = {
      ...snapshot,
      days_played: Array.from({ length: 41 }, (_, index) => {
        const day = new Date(2026, 4, 1 + index);
        const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
        return {
          ...snapshot.days_played[0],
          day: iso,
          first_game_at: `${iso}T19:00:00`,
          last_game_at: `${iso}T21:00:00`,
          games: index + 1,
        };
      }),
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(daySnapshot), { status: 200 })));
    const user = userEvent.setup();
    render(<App />);
    const pagination = await screen.findByRole('navigation', { name: 'Days played pagination' });
    const table = screen.getByRole('table', { name: 'Days played' });
    expect(within(table).getAllByRole('row')).toHaveLength(16);
    expect(within(table).getByText('41')).toBeInTheDocument();
    await user.click(within(pagination).getByRole('button', { name: 'Page 2' }));
    expect(within(pagination).getByText('Showing 16-30 of 41')).toBeInTheDocument();
    await user.click(within(pagination).getByRole('button', { name: 'Last page' }));
    expect(within(table).getAllByRole('row')).toHaveLength(12);
    expect(within(table).getByText('11')).toBeInTheDocument();
    const jump = within(pagination).getByRole('spinbutton', { name: 'Go to page' });
    await user.clear(jump);
    await user.type(jump, '2');
    await user.click(within(pagination).getByRole('button', { name: 'Go' }));
    expect(within(pagination).getByText('Page 2 of 3')).toBeInTheDocument();
    await user.click(within(pagination).getByRole('button', { name: 'First page' }));
    expect(within(table).getByText('41')).toBeInTheDocument();
  });

  it('pages the People view 15 a page', async () => {
    const peopleSnapshot = {
      ...snapshot,
      top_opponents: Array.from({ length: 40 }, (_, index) => ({
        opponent_name: `Opponent ${index + 1}`,
        games: 50 - index,
        wins: 1,
        losses: 1,
        win_rate: 50,
        last_played: '2026-05-01T19:00:00',
      })),
      opponents_total: 40,
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(peopleSnapshot), { status: 200 })));
    const user = userEvent.setup();
    render(<App />);
    const opponentsSection = (await screen.findByRole('heading', { name: 'Matchups' })).closest('section') as HTMLElement;
    await user.click(within(opponentsSection).getByRole('button', { name: 'People' }));
    const table = within(opponentsSection).getByRole('table', { name: 'Most-faced opponents' });
    expect(within(table).getAllByRole('row')).toHaveLength(16);
    expect(within(table).getByText('Opponent 15')).toBeInTheDocument();
    expect(within(table).queryByText('Opponent 16')).not.toBeInTheDocument();
    const pagination = within(opponentsSection).getByRole('navigation', { name: 'Most-faced opponents pagination' });
    expect(within(pagination).getByText('Showing 1-15 of 40')).toBeInTheDocument();
    // The pager says how many there are, so the footer line does not repeat it.
    expect(within(opponentsSection).queryByText(/of 40 opponents/)).not.toBeInTheDocument();
    await user.click(within(pagination).getByRole('button', { name: 'Last page' }));
    expect(within(table).getAllByRole('row')).toHaveLength(11);
    expect(within(table).getByText('Opponent 40')).toBeInTheDocument();
    // Sorting covers every row, not only the page shown.
    await user.click(within(table).getByRole('button', { name: /Matches/ }));
    expect(within(pagination).getByText('Showing 1-15 of 40')).toBeInTheDocument();
    expect(within(table).getByText('Opponent 40')).toBeInTheDocument();
  });

  it('says when the People view holds only the most faced opponents', async () => {
    const peopleSnapshot = {
      ...snapshot,
      top_opponents: Array.from({ length: 50 }, (_, index) => ({
        opponent_name: `Opponent ${index + 1}`,
        games: 60 - index,
        wins: 1,
        losses: 1,
        win_rate: 50,
        last_played: '2026-05-01T19:00:00',
      })),
      opponents_total: 1099,
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(peopleSnapshot), { status: 200 })));
    const user = userEvent.setup();
    render(<App />);
    const opponentsSection = (await screen.findByRole('heading', { name: 'Matchups' })).closest('section') as HTMLElement;
    await user.click(within(opponentsSection).getByRole('button', { name: 'People' }));
    expect(within(opponentsSection).getByText('The 50 most faced of 1099 opponents')).toBeInTheDocument();
  });

  it('counts a short People list in its footer', async () => {
    const peopleSnapshot = {
      ...snapshot,
      top_opponents: Array.from({ length: 3 }, (_, index) => ({
        opponent_name: `Opponent ${index + 1}`,
        games: 3 - index,
        wins: 1,
        losses: 0,
        win_rate: 100,
        last_played: '2026-05-01T19:00:00',
      })),
      opponents_total: 3,
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(peopleSnapshot), { status: 200 })));
    const user = userEvent.setup();
    render(<App />);
    const opponentsSection = (await screen.findByRole('heading', { name: 'Matchups' })).closest('section') as HTMLElement;
    await user.click(within(opponentsSection).getByRole('button', { name: 'People' }));
    expect(within(opponentsSection).getByText('Showing 1–3 of 3 opponents')).toBeInTheDocument();
    expect(within(opponentsSection).queryByRole('navigation', { name: 'Most-faced opponents pagination' })).not.toBeInTheDocument();
  });

  it('shows setup guidance when there are no tracked games yet', async () => {
    const emptySnapshot = {
      ...snapshot,
      summary: { games: 0, wins: 0, losses: 0, draws: 0, win_rate: null },
      decks: [],
      formats: [],
      play_draw: [],
      deck_play_draw: [],
      draw_quality: [],
      drawn_cards: [],
      momentum: [],
      combat_decks: [],
      combat_split: [],
      mana_readiness: [],
      schedule: { by_weekday: [], by_time_of_day: [] },
      fatigue: [],
      streaks: { games: 0, current: null, longest_win: 0, longest_loss: 0 },
      outcome_reasons: [],
      opener_lands: [],
      opponent_threats: [],
      matchups: [],
      recent: [],
      matches: [],
      days_played: [],
      trend: [],
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(emptySnapshot), { status: 200 })));
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'No tracked games yet' })).toBeInTheDocument();
    expect(screen.getByText(/the tracker is running/i)).toBeInTheDocument();
    // No developer commands on the fresh-install screen.
    expect(screen.queryByText(/venv\/bin\/python/)).toBeNull();
  });

  it('links game rows to the game detail page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(snapshot), { status: 200 })));
    render(<App />);

    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /6\/4\/26, 12:10AM/i })).toHaveAttribute(
      'href',
      '#/game/game-2?return=%23recent-games',
    );
    const recentTable = screen.getByRole('table', { name: 'Recent games' });
    const headers = within(recentTable)
      .getAllByRole('columnheader')
      .map((header) => header.textContent?.replace(/[↕↑↓]/g, '').trim());
    expect(headers).toEqual([
      'Started',
      'Deck',
      'Colors',
      'Format',
      'Outcome',
      'Opp',
      'Draw Status',
      'Play/Draw',
      'Cards Seen',
      'Lands Seen',
      'Turns',
      'Game Time',
      '',
    ]);
    expect(within(recentTable).queryByRole('columnheader', { name: 'Land Seen' })).not.toBeInTheDocument();
    expect(within(recentTable).queryByRole('columnheader', { name: /Your Avg Turn/i })).not.toBeInTheDocument();
    expect(within(recentTable).queryByRole('columnheader', { name: /Opp\. Avg Turn/i })).not.toBeInTheDocument();
    const recentGameRow = within(recentTable).getAllByRole('row')[1];
    expect(within(recentGameRow).getByText('Flood')).toHaveClass('badge-flood');
    expect(within(recentGameRow).getAllByText('10')).toHaveLength(2);
    expect(within(recentGameRow).getByText('7 (71%)')).toBeInTheDocument();
    const replayLink = within(recentGameRow).getByRole('link', { name: 'Watch replay' });
    expect(replayLink).toHaveAttribute('href', '#/replay/game-2?return=%23recent-games');
    expect(replayLink).toHaveClass('replay-link-recorded', 'replay-wide-only');
  });

  it('filters the recent window before grouping and carries the selected queue into All Games', async () => {
    window.location.hash = '#overview?deck=Boros+Mouse&days=7';
    const recent = [2, 1].map((n) => ({
      ...snapshot.recent[0], game_id: `g${n}`, match_id: 'm', game_number: n, best_of: 3,
      format_label: 'Standard Best-of-3', match_wins: 0, match_losses: 2,
      went_first: n === 1 ? 0 : 1,
    }));
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...snapshot, recent })));
    render(<App />);
    const table = await screen.findByRole('table', { name: 'Recent games' });
    const section = within(table.closest('section')!);
    expect(section.getByText('Your last 2 games, grouped by match.')).toBeVisible();
    expect(within(table).getByText('Loss 0–2')).toBeVisible();
    expect(within(table).getByTitle('Play/Draw in Game 1')).toHaveTextContent('Draw');
    expect(within(table).queryByRole('link', { name: 'Watch replay' })).toBeNull();
    fireEvent.click(within(table).getByRole('button', { name: 'Show match games' }));
    expect(within(table).getAllByText('Loss')).toHaveLength(2);
    expect(within(table).getAllByRole('link', { name: 'Watch replay' })).toHaveLength(2);
    expect(within(table).getByText('Play')).not.toHaveAttribute('title');

    const base = '#/games?deck=Boros+Mouse&days=7';
    fireEvent.click(section.getByRole('button', { name: 'Standard' }));
    expect(section.getByRole('link', { name: /View all Standard games/ })).toHaveAttribute('href', base + '&q=standard');
    fireEvent.click(section.getByRole('button', { name: 'BO3 Ranked' }));
    expect(section.getByText('No Standard BO3 Ranked games in your last 2 games.')).toBeVisible();
    expect(section.getByRole('link', { name: /View all Standard BO3 Ranked games/ })).toHaveAttribute('href', base + '&q=standard-bo3-ranked');
    fireEvent.click(section.getByRole('button', { name: 'All' }));
    expect(section.getByRole('link', { name: /View all games/ })).toHaveAttribute('href', base);
  });

  it.each([
    ['a stored result that disagrees', 'loss', 'Loss', 'Game score: 1–0. Match lost: it ended early.'],
    ['a stored result that agrees', 'win', 'Win', 'Match record: 1–0'],
    ['no stored result', null, 'Win', 'Match record: 1–0'],
    ['no field at all', undefined, 'Win', 'Match record: 1–0'],
  ])('rolls a Bo3 up in Recent Games by %s', async (_name, matchResult, badge, detailText) => {
    const bo3Game = {
      game_id: 'm1:game:1',
      match_id: 'm1',
      game_number: 1,
      best_of: 3,
      match_wins: 1,
      match_losses: 0,
      ...(matchResult === undefined ? {} : { match_result: matchResult }),
      started_at: '2026-06-04T00:01:00',
      deck_name: 'Boros Mouse',
      format_label: 'Standard Best-of-3 (Ranked)',
      outcome: 'win',
      mulligans: 0,
      duration_seconds: 120,
      total_turns: 7,
      flood_reasons: [],
      is_flood: false,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ ...snapshot, recent: [bo3Game] }), { status: 200 })),
    );

    render(<App />);

    const recentTable = await screen.findByRole('table', { name: 'Recent games' });
    const matchRow = within(recentTable).getAllByRole('row')[1];
    expect(within(matchRow).getByText(badge)).toBeInTheDocument();
    const toggle = within(matchRow).getByRole('button', { expanded: false });
    fireEvent.click(toggle);
    expect(
      within(recentTable).getByText((_content, element) =>
        Boolean(element?.classList.contains('match-record-detail') && element.textContent === detailText),
      ),
    ).toBeInTheDocument();
  });

  it('shows mana-screwed games in Recent Games with the legacy API shape', async () => {
    const manaScrewedSnapshot = {
      ...snapshot,
      draw_quality: snapshot.draw_quality.map((row) =>
        row.game_id === 'game-1'
          ? { ...row, cards_seen: 10, lands_seen: 1, land_seen_pct: 10 }
          : row,
      ),
      recent: [
        {
          game_id: 'game-1',
          started_at: '2026-06-04T00:01:00',
          deck_name: 'Boros Mouse',
          format_label: 'Standard Best-of-1',
          outcome: 'loss',
          mulligans: 0,
          duration_seconds: 120,
          total_turns: 7,
          flood_reasons: [],
          is_flood: false,
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(manaScrewedSnapshot), { status: 200 })),
    );

    render(<App />);

    const recentTable = await screen.findByRole('table', { name: 'Recent games' });
    expect(within(recentTable).getByText('Mana Screw')).toHaveClass('badge-screw');
  });

  it('corrects a legacy zero-step rank snapshot after a same-tier win', async () => {
    const legacyRankSnapshot = {
      ...snapshot,
      rank_progress: [
        {
          ...snapshot.rank_progress[0],
          id: 1,
          captured_at: '2026-07-26T01:46:01',
          rank_class: 'Diamond',
          rank_level: 4,
          rank_step: 0,
          raw_step: undefined,
          rank_score: 96,
          rank_label: 'Diamond 4 (0/6)',
          matches_won: 81,
          matches_lost: 62,
        },
        {
          ...snapshot.rank_progress[0],
          id: 2,
          captured_at: '2026-07-26T02:00:22',
          rank_class: 'Diamond',
          rank_level: 4,
          rank_step: 0,
          raw_step: undefined,
          rank_score: 96,
          rank_label: 'Diamond 4 (0/6)',
          matches_won: 82,
          matches_lost: 62,
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(legacyRankSnapshot), { status: 200 })),
    );

    render(<App />);

    expect(await screen.findByText(/1 of 6 steps/)).toBeInTheDocument();
  });

  it('returns from a game to the dashboard section that opened it', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/game')) {
        return new Response(JSON.stringify(gameDetail), { status: 200 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });

    try {
      render(<App />);
      const recentTable = await screen.findByRole('table', { name: 'Recent games' });
      await user.click(within(recentTable).getByRole('link', { name: /6\/4\/26, 12:10AM/i }));

      expect(await screen.findByRole('heading', { name: /Game 6\/4\/26/i }, { timeout: 4000 })).toBeInTheDocument();
      const backLinks = screen.getAllByRole('link', { name: 'Back to dashboard' });
      backLinks.forEach((link) => expect(link).toHaveAttribute('href', '#recent-games'));
      await user.click(backLinks[0]);

      await waitFor(() => expect(window.location.hash).toBe('#recent-games'));
      expect(await screen.findByRole('table', { name: 'Recent games' })).toBeInTheDocument();
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' }));
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
        configurable: true,
        value: originalScrollIntoView,
      });
    }
  });

  it('keeps Share and Watch replay in the header, above the Brawl commander tiles, on game detail', async () => {
    const brawlDetail = {
      ...gameDetail,
      game: { ...gameDetail.game, raw_format: 'Play_Brawl_Historic', format_label: 'Brawl' },
      player: { ...gameDetail.player, commanders: [{ card_name: 'Fblthp, Impossibly Lost', colors: 'U' }] },
      opponent: { ...gameDetail.opponent, commanders: [{ card_name: 'Laelia, the Blade Reforged', colors: 'R' }] },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new Response(JSON.stringify(String(url).startsWith('/api/game') ? brawlDetail : snapshot), { status: 200 }),
      ),
    );
    window.location.hash = '#/game/game-1';

    render(<App />);

    const commanders = await screen.findByRole('group', { name: 'Commanders' });
    const actionsRow = screen.getByRole('group', { name: 'Game actions' });
    const summary = document.getElementById('game-summary') as HTMLElement;
    expect(summary).toContainElement(actionsRow);
    expect(summary.nextElementSibling).toBe(commanders);
    expect(within(actionsRow).getByRole('link', { name: /Watch replay/ })).toBeInTheDocument();
  });

  it('opens the Share dialog from the game page, and straight away from ?share=1', async () => {
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } },
      close: { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open'); } },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).startsWith('/api/game')) return new Response(JSON.stringify(gameDetail), { status: 200 });
        if (String(url).startsWith('/api/replay')) return new Response(JSON.stringify({ error: 'replay_unavailable', reason: null }), { status: 404 });
        return new Response(JSON.stringify(snapshot), { status: 200 });
      }),
    );
    window.location.hash = '#/game/game-1';
    const { unmount } = render(<App />);
    const share = await screen.findByRole('button', { name: 'Share' });
    fireEvent.click(share);
    // The dialog is a lazy chunk: on a busy machine its import takes longer than the default second.
    const dialog = await screen.findByRole('dialog', { name: 'Share this game' }, { timeout: 10000 });
    expect(within(dialog).getByRole('tab', { name: 'X' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Share this game' })).not.toBeInTheDocument());
    unmount();

    window.location.hash = gameRouteHash('game-1', '#overview', undefined, { share: true });
    render(<App />);
    const opened = await screen.findByRole('dialog', { name: 'Share this game' }, { timeout: 10000 });
    // Used once: the address drops ?share=1, so a reload opens the page as usual.
    expect(window.location.hash).toBe('#/game/game-1?return=%23overview');
    fireEvent.click(within(opened).getByRole('button', { name: 'Close dialog' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Share this game' })).not.toBeInTheDocument());
    // Arriving at ?share=1 again from the same game page opens it.
    // The dialog waits for its extras with use(): let them settle inside act.
    await act(async () => {
      window.location.hash = '#/game/game-1?return=%23overview&share=1';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(await screen.findByRole('dialog', { name: 'Share this game' })).toBeInTheDocument();
  });

  it('routes to the game detail page and renders game sections', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/game')) {
        return new Response(JSON.stringify(gameDetail), { status: 200 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    window.location.hash = '#/game/game-1';
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByRole('heading', { name: /Game 6\/4\/26/i })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/game?id=game-1', expect.anything());
    expect(document.title).toContain('Game 6/4/26');
    // Share and the teal Watch replay button sit in the header itself, in the
    // same row as the game's details (right-aligned on its bottom line), so
    // they take no row of their own; the fixture's reconstructed availability
    // gives Watch replay its outline style and tooltip.
    const summary = document.getElementById('game-summary') as HTMLElement;
    const actionsRow = within(summary).getByRole('group', { name: 'Game actions' });
    expect(actionsRow.parentElement).toHaveClass('game-header-row');
    expect(actionsRow.previousElementSibling).toHaveClass('deck-detail-title');
    expect(screen.getByRole('region', { name: 'Game metrics' }).previousElementSibling).toBe(summary);
    // The row itself stays at every width: Share is for phones too; only Watch replay hides.
    expect(actionsRow).toHaveClass('game-detail-actions');
    expect(actionsRow).not.toHaveClass('replay-wide-only');
    expect(within(actionsRow).getByRole('button', { name: 'Share' })).not.toHaveClass('replay-wide-only');
    const watch = within(actionsRow).getByRole('link', { name: /Watch replay/ });
    expect(watch).toHaveAttribute('href', '#/replay/game-1?return=%23%2Fgame%2Fgame-1%3Freturn%3D%2523overview');
    expect(watch).toHaveClass('replay-link-button', 'replay-link-reconstructed', 'replay-wide-only');
    expect(watch).toHaveAttribute('title', 'Reconstructed from the event log (approximate board)');
    ['Turn Timing', 'Draw Quality', 'Life Totals', 'Opening Hand', 'Your Deck', 'Drawn Cards', 'Cards Played', 'Opponent Deck', 'Timeline'].forEach((sectionName) => {
      expect(screen.getByRole('heading', { name: sectionName })).toBeInTheDocument();
    });
    expect(screen.queryByRole('table', { name: 'Turn timing' })).not.toBeInTheDocument();
    expect(screen.getByText('You · 40 sec')).toBeInTheDocument();
    expect(screen.getByText('Opponent · 30 sec · Estimated')).toBeInTheDocument();
    const gameMetrics = screen.getByRole('region', { name: 'Game metrics' });
    expect(within(gameMetrics).queryByText('Outcome')).not.toBeInTheDocument();
    expect(within(gameMetrics).queryByText('Format')).not.toBeInTheDocument();
    expect(within(gameMetrics).getAllByRole('article')).toHaveLength(6);
    // Opponent mulligans unknown for this fixture -> dash, never a fake 0.
    expect(within(gameMetrics).getByText('Mulligans (You / Opp)').closest('.metric-card')).toHaveTextContent('0 / —');
    // Land percentages ride in the labels; the counts are the values.
    expect(screen.getByText('Lands Seen (73%)').closest('.metric-card')).toHaveTextContent('8');
    expect(screen.getByText('Lands Drawn (70%)').closest('.metric-card')).toHaveTextContent('7');
    expect(screen.getAllByText('Flood').length).toBeGreaterThan(0);
    const drawStatus = screen.getByText('Draw Status').closest('.metric-card');
    expect(drawStatus).toHaveClass('metric-card-info');
    expect(within(drawStatus as HTMLElement).getByText('Flood')).toBeInTheDocument();
    expect(screen.getByText('Flood evidence')).toHaveClass('badge-flood');
    screen
      .getAllByText('Flood')
      .filter((element) => element.classList.contains('badge'))
      .forEach((badge) => expect(badge).toHaveClass('badge-flood'));
    expect(screen.queryByText('Turn 1 begins')).not.toBeInTheDocument();
    const timelineFilters = screen.getByRole('group', { name: 'Timeline filters' });
    expect(within(timelineFilters).queryByRole('option', { name: 'turn' })).not.toBeInTheDocument();
    expect(screen.getByText('1 of 1 events')).toBeInTheDocument();
    const timelineSection = screen.getByRole('heading', { name: 'Timeline' }).closest('section');
    expect(timelineSection).not.toBeNull();
    const timeline = within(timelineSection as HTMLElement);
    const timelineReturnHash = gameRouteHash('game-1', '#overview', 'game-timeline');
    expect(timeline.getByRole('link', { name: '[Mouse Mentor]' })).toHaveAttribute(
      'href',
      cardRouteHash('Mouse Mentor', timelineReturnHash),
    );
    expect(timeline.getByRole('link', { name: '[Graveyard Trespasser]' })).toHaveAttribute(
      'href',
      cardRouteHash('Graveyard Trespasser', timelineReturnHash),
    );
    expect(timeline.queryByRole('link', { name: 'resolved' })).not.toBeInTheDocument();
    expect(timeline.queryByRole('link', { name: 'you' })).not.toBeInTheDocument();
    expect(timeline.queryByRole('link', { name: 'Skeleton Pirate' })).not.toBeInTheDocument();
    expect(timelineSection?.querySelector('.timeline-time')).toHaveTextContent('0:20');
    expect(timelineSection).toHaveTextContent('[Mouse Mentor]Creature2/1');
    expect(screen.getByRole('link', { name: 'Boros Mouse' })).toHaveAttribute('href', '#/deck/Boros%20Mouse');
    expect(screen.getByRole('link', { name: 'Opponent' })).toHaveAttribute('href', '#/opponent/Opponent');
    // The fixture saved no decklist: Your Deck says so in one sentence.
    expect(screen.getByText('No decklist was saved for this game.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Collapse / })).toHaveLength(11);

    const timingToggle = screen.getByRole('button', { name: 'Collapse Turn Timing' });
    await user.click(timingToggle);
    expect(timingToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Your Turn Time')).not.toBeVisible();
    expect(screen.getByRole('button', { name: 'Expand Turn Timing' })).toBeInTheDocument();
  });

  it('links each Game Detail timeline row to the replay at that event', async () => {
    const withIds = {
      ...gameDetail,
      timeline: gameDetail.timeline.map((row, index) => ({ ...row, id: 4100 + index })),
    };
    let detail: unknown = withIds;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).startsWith('/api/game')
          ? new Response(JSON.stringify(detail), { status: 200 })
          : new Response(JSON.stringify(snapshot), { status: 200 }),
      ),
    );
    window.location.hash = '#/game/game-1';
    const { unmount } = render(<App />);
    const timelineHeading = await screen.findByRole('heading', { name: 'Timeline' });
    const timeline = within(timelineHeading.closest('section') as HTMLElement);
    const link = timeline.getByRole('link', { name: 'Watch the replay from 0:20' });
    expect(link).toHaveAttribute(
      'href',
      replayRouteHash('game-1', { row: 4101, returnHash: gameRouteHash('game-1', '#overview', 'game-timeline') }),
    );
    expect(link).toHaveClass('replay-wide-only');
    unmount();

    // No links when the game cannot be replayed.
    detail = { ...withIds, game: { ...withIds.game, replay: { state: 'unavailable', reason: 'no events' } } };
    window.location.hash = '#/game/game-1';
    render(<App />);
    const heading = await screen.findByRole('heading', { name: 'Timeline' });
    expect(within(heading.closest('section') as HTMLElement).queryByRole('link', { name: /Watch the replay/ })).toBeNull();
    window.location.hash = '';
  });

  it('marks a three-draw low-land drought as mana screw', async () => {
    const manaScrewDetail = {
      ...gameDetail,
      opening_hand: [
        { display_name: 'Swamp', type_category: 'Land', hand_position: 1, copy_number: 1 },
      ],
      drawn: [
        { display_name: 'First Nonland', type_category: 'Creature', turn_number: 2, draw_position: 1, copy_number: 1 },
        { display_name: 'Second Nonland', type_category: 'Instant', turn_number: 4, draw_position: 2, copy_number: 1 },
        { display_name: 'Third Nonland', type_category: 'Creature', turn_number: 6, draw_position: 3, copy_number: 1 },
      ],
      draw_quality: {
        total_draws: 3,
        identified_draws: 3,
        land_draws: 0,
        land_draw_pct: 0,
        opening_lands: 1,
        total_cards_seen: 10,
        lands_seen: 1,
        land_seen_pct: 10,
        expected_land_rate: 40,
        expected_lands_seen: 4,
        longest_land_streak: 0,
        max_lands_in_eight: null,
        longest_low_land_drought: 3,
        low_land_drought_lands: 1,
        flood_reasons: [],
        is_flood: false,
        screw_reasons: ['3 consecutive nonland draws while stuck on 1 land'],
        is_screw: true,
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new Response(JSON.stringify(String(url).startsWith('/api/game') ? manaScrewDetail : snapshot), {
          status: 200,
        }),
      ),
    );
    window.location.hash = '#/game/game-1';

    render(<App />);

    expect(await screen.findByRole('heading', { name: /Game 6\/4\/26/i })).toBeInTheDocument();
    expect(screen.getAllByText('Mana Screw').length).toBeGreaterThan(0);
    const drawStatus = screen.getByText('Draw Status').closest('.metric-card');
    expect(drawStatus).toHaveClass('metric-card-screw');
    expect(within(drawStatus as HTMLElement).getByText('Mana Screw')).toBeInTheDocument();
    expect(screen.queryByText('Low-Land Drought')).not.toBeInTheDocument();
    expect(screen.getByText('Mana Screw Evidence')).toHaveClass('badge-screw');
    expect(screen.getByText('3 consecutive nonland draws while stuck on 1 land')).toBeInTheDocument();
    expect(screen.queryByText('Flood evidence')).not.toBeInTheDocument();
  });

  it('shows an unusual land streak with a normal land count as a land streak, not flood', async () => {
    const streakDetail = {
      ...gameDetail,
      draw_quality: {
        total_draws: 20,
        identified_draws: 20,
        land_draws: 6,
        land_draw_pct: 30,
        opening_lands: 3,
        total_cards_seen: 27,
        lands_seen: 9,
        land_seen_pct: 33.3,
        expected_land_rate: 40,
        expected_lands_seen: 10.8,
        longest_land_streak: 6,
        max_lands_in_eight: 6,
        longest_low_land_drought: 0,
        low_land_drought_lands: null,
        flood_reasons: [],
        is_flood: false,
        streak_reasons: ['6 land draws in a row (about a 4% chance in 20 draws)'],
        is_land_streak: true,
        screw_reasons: [],
        is_screw: false,
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        new Response(JSON.stringify(String(url).startsWith('/api/game') ? streakDetail : snapshot), {
          status: 200,
        }),
      ),
    );
    window.location.hash = '#/game/game-1';

    render(<App />);

    expect(await screen.findByRole('heading', { name: /Game 6\/4\/26/i })).toBeInTheDocument();
    const drawStatus = screen.getByText('Draw Status').closest('.metric-card');
    expect(within(drawStatus as HTMLElement).getByText('Land streak')).toBeInTheDocument();
    expect(screen.queryByText('Flood')).not.toBeInTheDocument();
    expect(screen.queryByText('Flood evidence')).not.toBeInTheDocument();
    expect(
      screen.getByText(/6 land draws in a row \(about a 4% chance in 20 draws\) · Not flood: 9 lands seen, about 10\.8 expected/),
    ).toBeInTheDocument();
    screen
      .getAllByText('Land streak')
      .filter((element) => element.classList.contains('badge'))
      .forEach((badge) => expect(badge).toHaveClass('badge-streak'));
  });

  describe('the opponent deck page', () => {
    const matchupBody = {
      opponent_deck: 'Lifegain',
      group: 'Lifegain',
      colors: 'WB',
      source: 'rule',
      games: 3,
      wins: 2,
      losses: 1,
      win_rate: 66.7,
      last_faced: '2026-06-04T00:10:00',
      play: { wins: 1, losses: 1 },
      draw: { wins: 1, losses: 0 },
      ranked: { games: 2, wins: 1, losses: 1 },
      unranked: { games: 1, wins: 1, losses: 0 },
      bo1: { games: 3, wins: 2, losses: 1 },
      bo3: { games: 0, wins: 0, losses: 0 },
      game1: { games: 0, wins: 0, losses: 0 },
      game2: { games: 0, wins: 0, losses: 0 },
      game3: { games: 0, wins: 0, losses: 0 },
      bo3_matches: { matches: 0, wins: 0, losses: 0 },
      cards: [],
      recent: [],
      names: [
        { name: 'Orzhov Lifegain', games: 2, colors: 'WB', source: 'rule', type: 'Lifegain' },
        { name: 'Mono-White Lifegain', games: 1, colors: 'W', source: 'rule', type: 'Lifegain' },
      ],
      decks: [{ deck_name: 'Boros Mouse', games: 3, wins: 2, losses: 1, win_rate: 66.7 }],
    };

    function stubMatchup(status = 200, body: unknown = matchupBody) {
      const fetchMock = vi.fn(async (url: string) => {
        const target = String(url);
        if (target.startsWith('/api/matchup')) {
          return new Response(status === 200 ? JSON.stringify(body) : 'No games', { status });
        }
        return new Response(JSON.stringify(snapshot), { status: 200 });
      });
      vi.stubGlobal('fetch', fetchMock);
      return fetchMock;
    }

    it('opens cold from its address: a group with its filters, with no Overview read', async () => {
      const fetchMock = stubMatchup();
      window.location.hash = matchupRouteHash('Lifegain', { group: true, filters: { deck: 'Boros Mouse', days: 30 } });
      render(<App />);

      expect(await screen.findByRole('heading', { level: 2, name: 'Lifegain' })).toBeInTheDocument();
      expect(await screen.findByText('2–1 in 3 games', { selector: '.matchup-focus-total' })).toBeInTheDocument();
      const urls = fetchMock.mock.calls.map((call) => String(call[0]));
      expect(urls).toContain('/api/matchup?group=Lifegain&deck=Boros+Mouse&days=30');
      expect(urls.some((url) => url.startsWith('/api/snapshot'))).toBe(false);
      expect(document.title).toBe('Tapps Tracker – Lifegain');
      expect(screen.getByRole('list', { name: 'Names in this group' })).toHaveTextContent('Orzhov Lifegain');
      // The deck filter names your deck; its own table is left out.
      expect(screen.queryByRole('table', { name: 'Your decks against Lifegain' })).toBeNull();
      const nav = screen.getByRole('navigation', { name: 'Dashboard sections' });
      expect(within(nav).getByRole('link', { name: 'Back to dashboard' })).toHaveAttribute('href', '#opponents');
      expect(within(nav).queryByRole('link', { name: 'Recent Games' })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: '← Back to Matchups' })).toHaveAttribute('href', '#opponents');
    });

    it('opens an exact name with a slash and an apostrophe, and lists your decks', async () => {
      const name = "Rakdos / Kiki's Combo";
      const fetchMock = stubMatchup(200, { ...matchupBody, opponent_deck: name, group: null, names: [{ name, games: 3 }] });
      window.location.hash = matchupRouteHash(name);
      render(<App />);

      expect(await screen.findByRole('heading', { level: 2, name })).toBeInTheDocument();
      expect(fetchMock.mock.calls.map((call) => String(call[0]))).toContain(
        `/api/matchup?opponent_deck=${encodeURIComponent(name).replace(/%20/g, '+').replace(/'/g, '%27')}`,
      );
      expect(await screen.findByRole('table', { name: `Your decks against ${name}` })).toBeInTheDocument();
      expect(document.title).toBe(`Tapps Tracker – ${name}`);
    });

    it('shows a plain empty state with the way back for a deck with no games in view', async () => {
      const fetchMock = stubMatchup(404);
      window.location.hash = matchupRouteHash('Gone Deck', { filters: { days: 7 } });
      render(<App />);

      expect(await screen.findByText('No constructed games against Gone Deck in view.')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByRole('link', { name: '← Back to Matchups' })).toHaveAttribute('href', '#opponents');
      expect(fetchMock.mock.calls.filter((call) => String(call[0]).startsWith('/api/matchup'))).toHaveLength(1);
    });

    it('shows the empty state without asking for an address that names no deck', async () => {
      const fetchMock = stubMatchup();
      window.location.hash = '#/matchup/';
      render(<App />);

      expect(await screen.findByText('This address names no opponent deck.')).toBeInTheDocument();
      expect(fetchMock.mock.calls.some((call) => String(call[0]).startsWith('/api/matchup'))).toBe(false);
      expect(document.title).toBe('Tapps Tracker – Opponent deck');
    });

    it('opens from the Overview grid and Back lands on the Matchups section', async () => {
      stubMatchup(200, { ...matchupBody, opponent_deck: 'Dimir Midrange', group: null, names: [{ name: 'Dimir Midrange', games: 1 }] });
      const user = userEvent.setup();
      const scrolled: string[] = [];
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
        configurable: true,
        value: function (this: HTMLElement) {
          scrolled.push(this.id);
        },
      });
      try {
        window.location.hash = '#overview?days=30';
        render(<App />);
        const grid = await screen.findByRole('table', { name: 'Record against opponent decks' });
        const link = within(grid).getByRole('link', { name: 'Dimir Midrange' });
        expect(link).toHaveAttribute('href', '#/matchup/Dimir%20Midrange?days=30');
        await user.click(link);
        expect(await screen.findByRole('heading', { level: 2, name: 'Dimir Midrange' })).toBeInTheDocument();
        expect(window.location.hash).toBe('#/matchup/Dimir%20Midrange?days=30');

        scrolled.length = 0;
        vi.mocked(window.scrollTo).mockClear();
        await act(async () => {
          window.history.back();
        });
        await waitFor(() => expect(window.location.hash).toBe('#overview?days=30'));
        expect(await screen.findByRole('table', { name: 'Record against opponent decks' })).toBeInTheDocument();
        await waitFor(() => expect(scrolled).toContain('opponents'));
        expect(window.scrollTo).not.toHaveBeenCalledWith({ top: 0, left: 0 });
      } finally {
        delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
    });
  });

  it('renders sortable head-to-head history for an opponent route', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/opponent')) {
        return new Response(JSON.stringify(opponentDetail), { status: 200 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    window.location.hash = '#/opponent/Opponent';

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Opponent' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/opponent?name=Opponent', expect.anything());
    expect(screen.getByRole('table', { name: 'Games against Opponent' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Game History' })).toBeInTheDocument();
    // The games table now shows your deck's colors, not its name.
    expect(screen.queryByRole('link', { name: 'Boros Mouse' })).toBeNull();
  });

  it('searches all tracked cards and opens the selected card detail', async () => {
    const shelteredDetail = {
      ...cardDetail,
      card_name: 'Sheltered by Ghosts',
      image_url: null,
    };
    const searchResults = [
      {
        card_name: 'Sheltered by Ghosts',
        type_category: 'Enchantment',
        games_seen: 12,
        deck_count: 2,
        total_played: 9,
        last_seen_at: '2026-06-04T00:10:00',
      },
    ];
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/search')) {
        return new Response(
          JSON.stringify({ cards: searchResults, decks: [], opponents: [] }),
          { status: 200 },
        );
      }
      if (String(url).startsWith('/api/cards')) {
        return new Response(JSON.stringify(searchResults), { status: 200 });
      }
      if (String(url).startsWith('/api/card')) {
        return new Response(JSON.stringify(shelteredDetail), { status: 200 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<App />);

    await screen.findByText('Tapps Tracker');
    await user.type(screen.getByRole('combobox', { name: 'Search by card or deck name' }), 'Sheltered by Ghosts');

    const result = await screen.findByRole('option', { name: /Sheltered by Ghosts.*12 games.*9 played/i });
    expect(result).toHaveAttribute('href', '#/card/Sheltered%20by%20Ghosts');
    await user.click(result);

    expect((await screen.findAllByRole('heading', { name: 'Sheltered by Ghosts' })).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Card Summary' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/card?name=Sheltered+by+Ghosts', expect.anything());
  });

  it('routes to the card detail page and renders card sections', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/card')) {
        return new Response(JSON.stringify(cardDetail), { status: 200 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    window.location.hash = '#/card/Mouse%20Mentor';

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Mouse Mentor' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Mouse Mentor card' })).toHaveAttribute(
      'src',
      'https://api.scryfall.com/cards/named?exact=Mouse+Mentor&format=image&version=normal',
    );
    expect(fetchMock).toHaveBeenCalledWith('/api/card?name=Mouse+Mentor', expect.anything());
    expect(document.title).toBe('Tapps Tracker – Mouse Mentor');
    [
      'Card Summary',
      'When Opponent Plays This Card',
      'Played By Side',
      'Your Decks',
      'Opening Hand Impact',
    ].forEach((sectionName) => {
      expect(screen.getByRole('heading', { name: sectionName })).toBeInTheDocument();
    });
    expect(screen.getByRole('region', { name: 'Opponent card impact' })).toHaveTextContent('Your Loss Rate50%');
    expect(screen.getByRole('link', { name: 'Boros Mouse' })).toHaveAttribute('href', '#/deck/Boros%20Mouse');
    screen.getAllByRole('link', { name: 'Back to dashboard' }).forEach((link) => {
      expect(link).toHaveAttribute('href', '#overview');
    });
  });

  it('returns a card opened from the timeline to the originating game', async () => {
    const gameHash = gameRouteHash('game-1', '#recent-games', 'game-timeline');
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/card')) {
        return new Response(JSON.stringify(cardDetail), { status: 200 });
      }
      if (String(url).startsWith('/api/game')) {
        return new Response(JSON.stringify(gameDetail), { status: 200 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    window.location.hash = cardRouteHash('Mouse Mentor', gameHash);
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Mouse Mentor' })).toBeInTheDocument();
    const backLinks = screen.getAllByRole('link', { name: '← Back to game' });
    backLinks.forEach((link) => expect(link).toHaveAttribute('href', gameHash));
    await user.click(backLinks[0]);

    await waitFor(() => expect(window.location.hash).toBe(gameHash));
    expect(await screen.findByRole('heading', { name: /Game 6\/4\/26/i })).toBeInTheDocument();
  });

  it('derives your opponent-card record from the legacy API perspective', async () => {
    const legacyCardDetail = {
      ...cardDetail,
      opponent_impact: undefined,
      by_role: cardDetail.by_role.map((row) =>
        row.role === 'opponent' ? { ...row, wins: 3, losses: 1, win_rate: 75 } : row,
      ),
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(legacyCardDetail), { status: 200 })),
    );
    window.location.hash = '#/card/Mouse%20Mentor';

    render(<App />);

    const impact = await screen.findByRole('region', { name: 'Opponent card impact' });
    expect(impact).toHaveTextContent('Your Record1–3');
    expect(impact).toHaveTextContent('Your Win Rate25%');
    expect(impact).toHaveTextContent('Your Loss Rate75%');
  });

  it('shows an error with a way back when the deck detail API fails', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/deck')) {
        return new Response('missing', { status: 404 });
      }
      return new Response(JSON.stringify(snapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    window.location.hash = '#/deck/Missing%20Deck';
    render(<App />);

    expect(await screen.findByText(/No recorded games for deck: Missing Deck/)).toBeInTheDocument();
    const backLinks = screen.getAllByRole('link', { name: /back to dashboard/i });
    expect(backLinks.length).toBeGreaterThan(0);
    backLinks.forEach((link) => {
      expect(link).toHaveAttribute('href', '#overview');
    });
  });

  it('refetches with query params when filters change', async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(
      async () => new Response(JSON.stringify(snapshot), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText('Tapps Tracker')).toBeInTheDocument();
    expect(lastSnapshotUrl(fetchMock)).toBe('/api/snapshot?trend_days=30&chart_context=1');

    // The deck filter is a searchable dropdown: open, type, pick.
    await user.click(screen.getByRole('button', { name: 'Deck filter' }));
    await user.type(screen.getByLabelText('Search decks in filter'), 'boros');
    await user.click(screen.getByRole('option', { name: 'Boros Mouse' }));
    await waitFor(() =>
      expect(lastSnapshotUrl(fetchMock)).toBe('/api/snapshot?deck=Boros+Mouse&trend_days=30&chart_context=1'),
    );

    await user.selectOptions(screen.getByLabelText('Period'), '30');
    await waitFor(() =>
      expect(lastSnapshotUrl(fetchMock)).toBe('/api/snapshot?deck=Boros+Mouse&days=30&trend_days=30&chart_context=1'),
    );

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(lastSnapshotUrl(fetchMock)).toBe('/api/snapshot?trend_days=30&chart_context=1'));
  });

  it('changes the trend range independently of the overview period', async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>(
      async () => new Response(JSON.stringify(snapshot), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<App />);

    const trendRange = await screen.findByLabelText('Range');
    expect(trendRange).toHaveValue('days:30');
    expect(trendRange.closest('#trend')).toContainElement(
      screen.getByLabelText('Selected range win rate and rolling extremes'),
    );
    expect(within(trendRange).getAllByRole('option').map((option) => option.textContent)).toContain('Last 100 games');
    await user.selectOptions(screen.getByLabelText('Period'), '7');
    await waitFor(() =>
      expect(lastSnapshotUrl(fetchMock)).toBe('/api/snapshot?days=7&trend_days=30&chart_context=1'),
    );
    await user.selectOptions(trendRange, 'days:0');
    await waitFor(() =>
      expect(lastSnapshotUrl(fetchMock)).toBe('/api/snapshot?days=7&trend_days=0&chart_context=1'),
    );
    await user.selectOptions(trendRange, 'games:25');
    await waitFor(() =>
      expect(lastSnapshotUrl(fetchMock)).toBe('/api/snapshot?days=7&trend_games=25&chart_context=1'),
    );
    expect(screen.getByLabelText('Period')).toHaveValue('7');
  });

  it('renders an error state when the API fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    render(<App />);

    expect(await screen.findByText(/Dashboard API returned 500/)).toBeInTheDocument();
  });

  it('refreshes the dashboard snapshot on an interval', async () => {
    vi.useFakeTimers();
    const updatedSnapshot = {
      ...snapshot,
      summary: { ...snapshot.summary, games: 3 },
      decks: [{ ...snapshot.decks[0], games: 3 }],
    };
    const responses = [
      new Response(JSON.stringify(snapshot), { status: 200, headers: { ETag: '"first"' } }),
      new Response(null, { status: 304 }),
      new Response(JSON.stringify(updatedSnapshot), { status: 200 }),
    ];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, options?: RequestInit) => {
      if (String(url).includes('/api/version')) {
        return new Response(JSON.stringify({ version: '0.0.0-test' }), { status: 200 });
      }
      if (String(url).includes('/api/live')) {
        return new Response(JSON.stringify({ tracker: { state: 'idle' } }), { status: 200 });
      }
      if (String(url).includes('/api/update')) {
        // The sidebar's update poller; an idle tracker shows no pill.
        return new Response(JSON.stringify({ state: 'up_to_date' }), { status: 200 });
      }
      if (!String(url).startsWith('/api/snapshot')) {
        // Card images and anything else: not an Overview refresh.
        return new Response('{}', { status: 404 });
      }
      expect(new Headers(options?.headers).get('If-None-Match')).toBe(responses.length === 3 ? null : '"first"');
      return responses.shift() ?? new Response('exhausted', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);

    await act(async () => {});
    const overview = screen.getByLabelText('Overview metrics');
    expect(within(overview).getByText('Games').closest('article')).toHaveTextContent('2');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    expect(responses).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(within(overview).getByText('Games').closest('article')).toHaveTextContent('2');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(responses).toHaveLength(0);
    expect(within(overview).getByText('Games').closest('article')).toHaveTextContent('3');
  });

  it('keeps the loaded dashboard visible when a refresh fails', async () => {
    vi.useFakeTimers();
    const responses = [
      new Response(JSON.stringify(snapshot), { status: 200 }),
      new Response('locked', { status: 500 }),
    ];
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes('/api/version')) {
        return new Response(JSON.stringify({ version: '0.0.0-test' }), { status: 200 });
      }
      if (String(url).includes('/api/live')) {
        return new Response(JSON.stringify({ tracker: { state: 'idle' } }), { status: 200 });
      }
      if (String(url).includes('/api/update')) {
        // The sidebar's update poller; an idle tracker shows no pill.
        return new Response(JSON.stringify({ state: 'up_to_date' }), { status: 200 });
      }
      if (!String(url).startsWith('/api/snapshot')) {
        // Card images and anything else: not an Overview refresh.
        return new Response('{}', { status: 404 });
      }
      return responses.shift() ?? new Response('exhausted', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);

    await act(async () => {});
    const overview = screen.getByLabelText('Overview metrics');
    expect(within(overview).getByText('Games').closest('article')).toHaveTextContent('2');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    expect(responses).toHaveLength(0);
    expect(within(overview).getByText('Games').closest('article')).toHaveTextContent('2');
    expect(screen.getByRole('status')).toHaveTextContent('Latest refresh failed: Dashboard API returned 500');
  });

  it('aborts a stale refresh before starting the next poll', async () => {
    vi.useFakeTimers();
    const latestSnapshot = {
      ...snapshot,
      summary: { ...snapshot.summary, games: 4 },
      decks: [{ ...snapshot.decks[0], games: 4 }],
    };
    let callCount = 0;
    let staleSignal: AbortSignal | undefined;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      if (String(_url).includes('/api/version')) {
        return Promise.resolve(new Response(JSON.stringify({ version: '0.0.0-test' }), { status: 200 }));
      }
      if (String(_url).includes('/api/live')) {
        return Promise.resolve(
          new Response(JSON.stringify({ tracker: { state: 'idle' } }), { status: 200 }),
        );
      }
      if (String(_url).includes('/api/update')) {
        return Promise.resolve(new Response(JSON.stringify({ state: 'up_to_date' }), { status: 200 }));
      }
      if (!String(_url).startsWith('/api/snapshot')) {
        // Card images and anything else: not an Overview refresh.
        return Promise.resolve(new Response('{}', { status: 404 }));
      }
      callCount += 1;
      if (callCount === 1) {
        return Promise.resolve(new Response(JSON.stringify(snapshot), { status: 200 }));
      }
      if (callCount === 2) {
        staleSignal = init?.signal ?? undefined;
        return new Promise<Response>(() => {});
      }
      return Promise.resolve(new Response(JSON.stringify(latestSnapshot), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);

    await act(async () => {});
    const overview = screen.getByLabelText('Overview metrics');
    expect(within(overview).getByText('Games').closest('article')).toHaveTextContent('2');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    expect(callCount).toBe(2);
    expect(staleSignal?.aborted).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    expect(callCount).toBe(3);
    expect(staleSignal?.aborted).toBe(true);
    expect(within(overview).getByText('Games').closest('article')).toHaveTextContent('4');
  });
});
