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

function localStamp(at: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}:00`;
}

/**
 * A made-up history of about `count` games, newest last, with many
 * Best-of-3 matches among Bo1 games: 2–0, 0–2, 2–1 and 1–2 matches, a match
 * that ended early (game 1 won, then the match lost at the sideboard screen:
 * stored `loss` over a 1–0 score) and a level match still being played.
 * Each row carries its match's whole game score, as All Games sends it.
 */
export function matchHistory(count: number): AllGamesRow[] {
  const rows: AllGamesRow[] = [];
  const start = new Date(2026, 5, 1, 9, 0);
  let unit = 0;
  while (rows.length < count) {
    const kind = unit % 15;
    const matchId = `match-${unit}`;
    let results: Array<'win' | 'loss'>;
    let stored: string | null | undefined;
    if (kind % 5 === 0 || kind % 5 === 2) results = [];
    else if (kind === 1 || kind === 11) results = ['win', 'win'];
    else if (kind === 6) results = ['loss', 'loss'];
    else if (kind === 3 || kind === 13) results = ['win', 'loss', 'win'];
    else if (kind === 8) results = ['loss', 'win', 'loss'];
    else if (kind === 4) [results, stored] = [['win'], 'loss'];
    else if (kind === 9) [results, stored] = [['win', 'loss'], null];
    else [results, stored] = [['loss', 'win', 'win'], 'win'];
    const at = () => new Date(start.getTime() + rows.length * 25 * 60_000);
    if (!results.length) {
      const index = rows.length;
      rows.push(
        gameRow(index, {
          game_id: `game-${index}`,
          match_id: matchId,
          game_number: 1,
          best_of: 1,
          format_label: unit % 2 ? 'Standard Best-of-1 (Ranked)' : 'Historic Best-of-1',
          started_at: localStamp(at()),
        }),
      );
    } else {
      const wins = results.filter((result) => result === 'win').length;
      const deck = DECKS[unit % DECKS.length];
      results.forEach((outcome, number) => {
        const index = rows.length;
        const row = gameRow(index, {
          game_id: `game-${index}`,
          match_id: matchId,
          game_number: number + 1,
          best_of: 3,
          format_label: 'Standard Best-of-3 (Ranked)',
          deck_name: deck[0],
          deck_colors: deck[1],
          opponent_name: opponentNameOf(unit),
          outcome,
          match_wins: wins,
          match_losses: results.length - wins,
          started_at: localStamp(at()),
        });
        if (stored !== undefined) row.match_result = stored;
        rows.push(row);
      });
    }
    unit += 1;
  }
  return rows;
}
