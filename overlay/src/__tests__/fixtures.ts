import type { OverlayPayload, OverlayState } from '../types';
import { card, inGameState, inGamePayload, opponentBlock } from '../preview';
export { card, inGameState, inGamePayload, opponentBlock, todayRecord, drawQuality } from '../preview';

export function idlePayload(): OverlayPayload {
  return {
    tracker: { state: 'idle', session_id: 's1' },
    state: { ...inGameState(), game_active: false, deck_name: null, opponent_name: null, turn_number: null, cards: [], library_size: 0, deck_size: 0, lands_left: 0, lands_total: 0, land_odds: { '1': 0, '2': 0, '3': 0 } },
    head_to_head: null,
  };
}

export function offlinePayload(): OverlayPayload {
  return { tracker: { state: 'offline', session_id: null }, state: null, head_to_head: null };
}

export function brawlState(): OverlayState {
  const lib = 84;
  const names = ['Sol Ring', 'Arcane Signet', 'Swords to Plowshares', 'Counterspell', 'Teferi, Hero of Dominaria', 'Wrath of God', 'Mulldrifter', 'Path to Exile'];
  const cards = names.map((n, i) => card(n, i % 2 ? 'Instant' : 'Creature', i % 3 ? '{1}{W}' : '{U}{U}', 1, i < 3 ? 0 : 1, lib));
  cards.push(card('Plains', 'Land', null, 18, 15, lib), card('Island', 'Land', null, 16, 14, lib), card('Hallowed Fountain', 'Land', null, 1, 1, lib));
  return {
    ...inGameState(),
    deck_name: 'Azorius Control',
    format_label: 'Historic Brawl',
    player_commanders: ['Teferi, Time Raveler'],
    deck_size: 100,
    library_size: lib,
    lands_left: 30,
    lands_total: 35,
    cards,
  };
}

export function opponentPayload(): OverlayPayload {
  return { ...inGamePayload(), opponent: opponentBlock() };
}

/** Between game 1 and game 2 of a Bo3, with a saved plan. */
export function sideboardPlan(overrides: Partial<NonNullable<OverlayPayload['sideboard_plan']>> = {}): NonNullable<OverlayPayload['sideboard_plan']> {
  return {
    source: 'plan',
    deck: 'Golgari Midrange',
    opponent: 'Azorius Lifegain',
    group: 'Lifegain',
    next_game: 2,
    games: [{ number: 1, outcome: 'win' }],
    chooser: 'them',
    cards_in: [
      { name: 'Duress', quantity: 1, mana_cost: '{B}' },
      { name: 'Qarsi Revenant', quantity: 2, mana_cost: '{1}{B}{B}' },
    ],
    cards_out: [{ name: 'Requiting Hex', quantity: 2, mana_cost: '{B}' }],
    note: 'Discard first.',
    total: 61,
    match_date: null,
    match_record: null,
    ...overrides,
  };
}

export function planPayload(overrides: Partial<NonNullable<OverlayPayload['sideboard_plan']>> = {}): OverlayPayload {
  const state = { ...inGameState(), game_active: false, game_over: true };
  return { ...inGamePayload(), state, tracker: { state: 'idle', session_id: 's' }, sideboard_plan: sideboardPlan(overrides) };
}
