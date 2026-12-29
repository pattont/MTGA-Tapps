/**
 * The Bo3 rollup of a list of games (pure, tested): the games of one
 * best-of-three match become one row, with the games nested beneath it as
 * "Game N" rows. Recent Games (the Overview), All Games and the opponent page
 * all roll their games up here, so a match reads the same everywhere: the
 * row stands for the match (its start is game 1's, its outcome the match's by
 * `matchResult.matchOutcome`), and each page adds the totals its columns show.
 * A Bo1 game, or a game with no match, passes through untouched. A Bo3 match
 * with only one game in the list is still a match row (with one game under
 * it), since the match's result need not be that game's.
 */
import { matchOutcome, type MatchTally } from './matchResult';
import type { RecentGameWithDrawQuality } from './recentGameColumns';

/** What a game row needs to be rolled up. */
export interface MatchRollupGame extends MatchTally {
  game_id: string;
  match_id?: string | null;
  game_number?: number | null;
  best_of?: number | null;
  started_at: string;
  outcome: string | null;
}

/** A row of a rolled-up list: a game, or a match with its games under it. */
export type MatchRollupRow<T> = T & {
  /** True for a synthetic Bo3 match rollup row. */
  match_row?: boolean;
  /** "Game N" label on the per-game sub-rows of a match rollup. */
  game_label?: string;
  /** The games of a Bo3 match, nested under its rollup row, by game number. */
  sub_games?: MatchRollupRow<T>[];
};

export function sumOrNull(values: Array<number | null | undefined>): number | null {
  const present = values.filter((value): value is number => value !== null && value !== undefined);
  return present.length ? present.reduce((total, value) => total + value, 0) : null;
}

/** WUBRG-ordered union of opponent color strings ("C" only when everything
    seen was colorless — it's noise next to real colors). */
export function unionColors(values: Array<string | undefined>): string {
  const seen = new Set(values.flatMap((value) => (value ? value.split('') : [])));
  const colored = ['W', 'U', 'B', 'R', 'G']
    .filter((color) => seen.has(color))
    .join('');
  if (colored) {
    return colored;
  }
  return seen.has('C') ? 'C' : '';
}

/**
 * Collapse the games of each Bo3 match into one rollup row, in the place of
 * the match's first game in `rows`, with the games nested beneath it.
 * `summarize` gives the match row's totals from its games (in game order).
 */
export function rollUpMatches<T extends MatchRollupGame>(
  rows: T[],
  summarize: (games: MatchRollupRow<T>[]) => Partial<T>,
): MatchRollupRow<T>[] {
  const grouped: MatchRollupRow<T>[] = [];
  const matchRowByMatchId = new Map<string, MatchRollupRow<T>>();
  for (const row of rows) {
    const matchId = row.match_id;
    if (!matchId || (row.best_of ?? 1) <= 1) {
      grouped.push(row);
      continue;
    }
    const subRow: MatchRollupRow<T> = { ...row, game_label: `Game ${row.game_number ?? '?'}` };
    const existing = matchRowByMatchId.get(matchId);
    if (existing?.sub_games) {
      existing.sub_games.push(subRow);
      continue;
    }
    const matchRow: MatchRollupRow<T> = { ...row, match_row: true, sub_games: [subRow] };
    matchRowByMatchId.set(matchId, matchRow);
    grouped.push(matchRow);
  }
  for (const matchRow of matchRowByMatchId.values()) {
    const games = (matchRow.sub_games ?? []).sort(
      (a, b) => (a.game_number ?? 0) - (b.game_number ?? 0),
    );
    matchRow.sub_games = games;
    const first = games[0];
    Object.assign(
      matchRow,
      {
        game_id: first?.game_id ?? matchRow.game_id,
        started_at: first?.started_at ?? matchRow.started_at,
        outcome: matchOutcome(matchRow, matchRow.outcome),
      },
      summarize(games),
    );
  }
  return grouped;
}

/**
 * Recent Games' and All Games' rollup: the match row adds up its games'
 * mulligans, turns, game time, cards and lands seen; its opponent colors are
 * every game's; it is flood, screw or a land streak when any game was.
 */
export function groupRecentGames(rows: RecentGameWithDrawQuality[]): RecentGameWithDrawQuality[] {
  return rollUpMatches(rows, (games) => {
    const cards = sumOrNull(games.map((game) => game.cards_seen));
    const lands = sumOrNull(games.map((game) => game.lands_seen));
    return {
      // The recent window or a filter can exclude Game 1. Never substitute a later game.
      went_first: games.find((game) => game.game_number === 1)?.went_first ?? null,
      opp_colors: unionColors(games.map((game) => game.opp_colors)),
      mulligans: sumOrNull(games.map((game) => game.mulligans)),
      total_turns: sumOrNull(games.map((game) => game.total_turns)),
      duration_seconds: sumOrNull(games.map((game) => game.duration_seconds)),
      cards_seen: cards,
      lands_seen: lands,
      is_flood: games.some((game) => game.is_flood),
      is_screw: games.some((game) => game.is_screw),
      is_land_streak: games.some((game) => game.is_land_streak),
      land_seen_pct: cards && lands !== null ? (100 * lands) / cards : null,
    };
  });
}
