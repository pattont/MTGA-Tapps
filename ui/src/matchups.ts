import type { MatchupRow } from './api';

/** A win rate over fewer decided games than this is shown faint, in brackets. */
export const LOW_SAMPLE = 5;

export interface Rate {
  wins: number;
  losses: number;
  /** Percentage of decided games won; null with none decided. */
  rate: number | null;
}

/** One opponent deck, summed over every own deck that faced it. */
export interface MatchupGroup {
  /** Null for "Not named": opponents with only a colour name. */
  opponentDeck: string | null;
  games: number;
  wins: number;
  losses: number;
  winRate: number | null;
  /** Bo3 matches only: game 1, and games 2-3. */
  g1: Rate;
  later: Rate;
  /** The own decks against it, most games first. */
  decks: MatchupRow[];
}

export function rateOf(wins: number, losses: number): Rate {
  const decided = wins + losses;
  return { wins, losses, rate: decided ? (100 * wins) / decided : null };
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * The rows this build can show. A missing list is empty, and rows in an
 * older tracker's shape (no `opponent_deck`, no `games`) are left out.
 */
export function usableMatchupRows(rows: readonly MatchupRow[] | null | undefined): MatchupRow[] {
  if (!Array.isArray(rows)) {
    return [];
  }
  return rows
    .filter(
      (row): row is MatchupRow =>
        typeof row === 'object' &&
        row !== null &&
        'opponent_deck' in row &&
        (typeof row.opponent_deck === 'string' || row.opponent_deck === null) &&
        typeof row.games === 'number',
    )
    .map((row) => ({
      deck_name: row.deck_name,
      opponent_deck: row.opponent_deck,
      games: row.games,
      wins: count(row.wins),
      losses: count(row.losses),
      win_rate: row.win_rate ?? null,
      g1_wins: count(row.g1_wins),
      g1_losses: count(row.g1_losses),
      later_wins: count(row.later_wins),
      later_losses: count(row.later_losses),
    }));
}

function byGames<T extends { games: number }>(name: (item: T) => string) {
  return (left: T, right: T) => right.games - left.games || name(left).localeCompare(name(right));
}

/**
 * Rows grouped by opponent deck, most games first; the "Not named" group
 * (null) always comes last.
 */
export function groupMatchups(rows: MatchupRow[]): MatchupGroup[] {
  const byOpponent = new Map<string | null, MatchupRow[]>();
  for (const row of rows) {
    const decks = byOpponent.get(row.opponent_deck);
    if (decks) {
      decks.push(row);
    } else {
      byOpponent.set(row.opponent_deck, [row]);
    }
  }
  const groups = [...byOpponent].map(([opponentDeck, decks]): MatchupGroup => {
    const sum = (field: keyof MatchupRow) => decks.reduce((total, deck) => total + count(deck[field]), 0);
    const wins = sum('wins');
    const losses = sum('losses');
    return {
      opponentDeck,
      games: sum('games'),
      wins,
      losses,
      winRate: rateOf(wins, losses).rate,
      g1: rateOf(sum('g1_wins'), sum('g1_losses')),
      later: rateOf(sum('later_wins'), sum('later_losses')),
      decks: [...decks].sort(byGames((deck) => deck.deck_name)),
    };
  });
  const named = groups.filter((group) => group.opponentDeck !== null);
  const notNamed = groups.filter((group) => group.opponentDeck === null);
  return [...named.sort(byGames((group) => group.opponentDeck ?? '')), ...notNamed];
}

/** Whether any game in view was part of a Bo3 match. */
export function hasBo3(rows: MatchupRow[]): boolean {
  return rows.some(
    (row) => count(row.g1_wins) + count(row.g1_losses) + count(row.later_wins) + count(row.later_losses) > 0,
  );
}
