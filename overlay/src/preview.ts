import type { OverlayPayload, OverlayState } from './types';

// This sample stays in the webviews. It never enters the tracker or the shared live payload.
export function card(name: string, type: string, cost: string | null, total: number, left: number, library: number, extra: Partial<OverlayState['cards'][number]> = {}) {
  const mv = cost ? (cost.match(/\{([^}]+)\}/g) ?? []).reduce((sum, s) => sum + (/^\{\d+\}$/.test(s) ? Number(s.slice(1, -1)) : 1), 0) : 0;
  const odds = (n: number) => (left <= 0 || library <= 0 ? 0 : Math.round((1 - [...Array(Math.min(n, library))].reduce((r, _, i) => (r * (library - left - i)) / (library - i), 1)) * 1000) / 10);
  return {
    name,
    type_category: type,
    mana_cost: cost,
    mana_value: mv,
    total,
    left,
    land: type === 'Land',
    basic: ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(name),
    odds: { '1': odds(1), '2': odds(2), '3': odds(3) },
    ...extra,
  };
}

/** Mono-red-ish 60-card deck, turn 5, 41 in the library. */
export function inGameState(): OverlayState {
  const lib = 41;
  const cards = [
    card('Monastery Swiftspear', 'Creature', '{R}', 4, 2, lib),
    card('Heartfire Hero', 'Creature', '{R}', 4, 3, lib),
    card('Emberheart Challenger', 'Creature', '{1}{R}', 4, 4, lib),
    card('Slickshot Show-Off', 'Creature', '{1}{R}', 4, 3, lib),
    card('Screaming Nemesis', 'Creature', '{2}{R}', 3, 2, lib),
    card('Lightning Strike', 'Instant', '{1}{R}', 4, 3, lib),
    card('Monstrous Rage', 'Instant', '{R}', 4, 4, lib),
    card('Shock', 'Instant', '{R}', 4, 0, lib),
    card('Torch the Tower', 'Instant', '{R}', 2, 2, lib),
    card('Witchstalker Frenzy', 'Instant', '{2}{R}', 2, 2, lib),
    card('Burst Lightning', 'Instant', '{R}', 3, 3, lib),
    card('Kumano Faces Kakkazan', 'Enchantment', '{R}', 2, 2, lib),
    card('Mountain', 'Land', null, 16, 8, lib),
    card('Rockface Village', 'Land', null, 4, 3, lib),
  ];
  const landsLeft = 11;
  return {
    game_active: true,
    game_over: false,
    mid_game_attach: false,
    deck_name: 'Mono-Red Aggro',
    format_label: 'Standard Best-of-1 (Ranked)',
    match_type: 'Ladder',
    opponent_name: 'sansastark',
    turn_number: 5,
    on_play: true,
    player_commanders: [],
    opponent_commanders: [],
    deck_size: 60,
    library_size: lib,
    unaccounted: 0,
    lands_left: landsLeft,
    lands_total: 20,
    land_odds: { '1': 26.8, '2': 47.3, '3': 62.1 },
    cards,
    updated_at: '2026-09-02T18:00:00Z',
  };
}

export function inGamePayload(): OverlayPayload {
  return { tracker: { state: 'live', session_id: 's1' }, state: inGameState(), head_to_head: { wins: 1, losses: 2 } };
}

export function drawQuality(): NonNullable<OverlayPayload['draw_quality']> {
  return {
    lands_seen: 7,
    total_cards_seen: 10,
    expected_lands_seen: 4,
    expected_land_rate: 40,
    deck_size: 60,
    deck_lands: 24,
    is_flood: true,
    is_screw: false,
    is_land_streak: false,
  };
}

export function todayRecord(): NonNullable<OverlayPayload['today']> {
  return {
    games: 8,
    wins: 6,
    losses: 2,
    draws: 0,
    win_rate: 75,
    play: { wins: 2, losses: 1 },
    draw: { wins: 4, losses: 1 },
    rank: { rank_class: 'Diamond', rank_level: 2, rank_step: 3, rank_steps: 6, mythic_percentile: null, mythic_rank: null },
    deck: { wins: 3, losses: 1 },
  };
}

export function opponentBlock(): NonNullable<OverlayPayload['opponent']> {
  return {
    colors: 'BR',
    lands: 4,
    deck: { label: 'Rakdos Midrange', source: 'history', matched_cards: 3 },
    record: { wins: 3, losses: 1 },
    seen: [
      { name: 'Swamp', type: 'Land', mana_cost: null, mana_value: 0, count: 2 },
      { name: 'Bloodtithe Harvester', type: 'Creature', mana_cost: '{B}{R}', mana_value: 2, count: 1 },
      { name: 'Blood Crypt', type: 'Land', mana_cost: null, mana_value: 0, count: 1 },
      { name: 'Go for the Throat', type: 'Instant', mana_cost: '{1}{B}', mana_value: 2, count: 2 },
      { name: 'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', type: 'Enchantment', mana_cost: '{2}{R}', mana_value: 3, count: 1 },
      { name: 'Mountain', type: 'Land', mana_cost: null, mana_value: 0, count: 1 },
      { name: 'Cut Down', type: 'Instant', mana_cost: '{B}', mana_value: 1, count: 1 },
    ],
  };
}

const example = inGamePayload();
export const previewGame: OverlayPayload = {
  ...example,
  state: { ...example.state!, format_label: 'Standard Best-of-3 (Ranked)', match_type: 'best_of_3', opponent_zones: { library: 48, size: 60, hand: 4, graveyard: 3, graveyard_mv: 5 }, deck_name: 'Preview · Mono-Red', opponent_name: 'Sample opponent' },
  opponent: {
    ...opponentBlock(),
    opponent_history: [
      { game: 1, cards: [
        { name: 'Duress', type: 'Sorcery', mana_cost: '{B}', mana_value: 1, count: 2 },
        { name: 'Swamp', type: 'Land', mana_cost: null, mana_value: 0, count: 3 },
        { name: 'Abrade', type: 'Instant', mana_cost: '{1}{R}', mana_value: 2, count: 0 },
      ] },
      { game: 2, cards: [
        { name: 'Go for the Throat', type: 'Instant', mana_cost: '{1}{B}', mana_value: 2, count: 1 },
        { name: 'Mountain', type: 'Land', mana_cost: null, mana_value: 0, count: 2 },
      ] },
    ],
  },
  today: todayRecord(),
  draw_quality: drawQuality(),
};
