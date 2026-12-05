/** Invented All Games rows for the games report's tests: made-up decks and opponents only. */
import type { AllGamesRow } from '../api';

const DECKS: Array<[string, string]> = [
  ['Gearwright Artifacts (X)', 'UR'],
  ['Mono-Green Landfall', 'G'],
  ['Boros Mice', 'WR'],
  ['Dimir Midrange', 'UB'],
  ['Selesnya Auras', 'WG'],
  ['Jeskai Control', 'WUR'],
  ['Golgari Food', 'BG'],
  ['Simic Ramp', 'UG'],
  ['Izzet Prowess', 'UR'],
  ['Orzhov Clerics', 'WB'],
];
const FORMATS = ['Standard Best-of-1 (Ranked)', 'Standard Best-of-3 (Ranked)', 'Historic Best-of-1', 'Premier Draft - MSH'];
const OPP_COLORS = ['BR', 'UB', 'G', 'WU', 'WUBRG', '', 'R', 'BG', 'C', 'WR', 'UG'];
const OUTCOMES = ['win', 'loss', 'win', 'win', 'loss', 'draw', 'win', 'loss', null];

/** A made-up opponent's display name, never a real player's. */
export function opponentNameOf(index: number): string {
  return `Zibbleworth#${String(10_000 + index)}`;
}

export function gameRow(index: number, extra: Partial<AllGamesRow> = {}): AllGamesRow {
  const [deck, colors] = DECKS[index % 7 === 0 ? 0 : index % DECKS.length];
  const day = 1 + (index % 28);
  const month = 11 - Math.floor(index / 28) % 11;
  const hour = 8 + (index % 13);
  const format = FORMATS[index % FORMATS.length];
  const bestOf = format.includes('Best-of-3') ? 3 : 1;
  const lands = 10 + (index % 9);
  const cards = 26 + (index % 11);
  return {
    game_id: `game-${index}`,
    match_id: `match-${Math.floor(index / 2)}`,
    game_number: bestOf === 3 ? 1 + (index % 3) : 1,
    started_at: `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}:00`,
    deck_name: deck,
    deck_colors: colors,
    format_label: format,
    best_of: bestOf,
    outcome: OUTCOMES[index % OUTCOMES.length],
    mulligans: index % 6 === 0 ? 1 : 0,
    went_first: index % 5 === 0 ? null : index % 2,
    duration_seconds: 360 + (index % 17) * 45,
    total_turns: 6 + (index % 9),
    flood_reasons: [],
    is_flood: index % 11 === 3,
    is_screw: index % 13 === 4,
    is_land_streak: index % 17 === 5,
    opp_colors: OPP_COLORS[index % OPP_COLORS.length],
    opponent_name: opponentNameOf(index),
    cards_seen: cards,
    lands_seen: lands,
    land_seen_pct: (lands / cards) * 100,
    ...extra,
  };
}

export function gameRows(count: number): AllGamesRow[] {
  return Array.from({ length: count }, (_, index) => gameRow(index));
}
