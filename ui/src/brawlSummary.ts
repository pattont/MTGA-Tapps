/**
 * The Overview's Brawl summary row, as pure rules: which commanders it names
 * and the words under them. `components/BrawlSummary.tsx` draws it.
 */
import type { BrawlQueueRow, BrawlSummary, CommanderRow } from './api';

/** Decided games a commander needs before one game cannot make it the best or the worst. */
export const COMMANDER_MIN_GAMES = 5;

const decided = (row: CommanderRow) => row.wins + row.losses;

/**
 * Your highest-win-rate commander among those with `COMMANDER_MIN_GAMES`
 * decided games (ties broken by games played), so a 1–0 commander does not
 * outrank a 6–2 one. While none has that many, the best of all of them.
 */
export function bestCommander(rows: CommanderRow[]): CommanderRow | null {
  const played = rows.filter((row) => row.games > 0);
  if (played.length === 0) {
    return null;
  }
  const proven = played.filter((row) => decided(row) >= COMMANDER_MIN_GAMES);
  return [...(proven.length ? proven : played)].sort(
    (a, b) => (b.win_rate ?? -1) - (a.win_rate ?? -1) || b.games - a.games,
  )[0];
}

/**
 * The opponent commander you do worst against: the lowest win rate among those
 * you have `COMMANDER_MIN_GAMES` decided games against (more losses on a tie).
 * While none has that many, the one that has beaten you most often. Null until
 * a commander has beaten you.
 */
export function worstOpponentCommander(rows: CommanderRow[]): CommanderRow | null {
  const beatUs = rows.filter((row) => row.losses > 0);
  if (beatUs.length === 0) {
    return null;
  }
  const proven = beatUs.filter((row) => decided(row) >= COMMANDER_MIN_GAMES);
  if (proven.length) {
    return [...proven].sort(
      (a, b) => (a.win_rate ?? 101) - (b.win_rate ?? 101) || b.losses - a.losses,
    )[0];
  }
  return [...beatUs].sort(
    (a, b) => b.losses - a.losses || (a.win_rate ?? 101) - (b.win_rate ?? 101),
  )[0];
}

/** "21–17": a record with an en dash and no spaces, as the rest of the dashboard writes it. */
export function recordText(wins: number, losses: number): string {
  return `${wins}–${losses}`;
}

/** "21–17 in 38 games", "1–0 in 1 game". */
export function recordInGames(wins: number, losses: number, games: number): string {
  return `${recordText(wins, losses)} in ${games} ${games === 1 ? 'game' : 'games'}`;
}

/**
 * The queues worth a card of their own: more than one played. With a single
 * queue the card would repeat the record beside it.
 */
export function queuesToShow(summary: BrawlSummary): BrawlQueueRow[] {
  const played = summary.queues.filter((queue) => queue.games > 0);
  return played.length > 1 ? played : [];
}

/** The share of decided games won, for a bar; null with none decided. */
export function winShare(wins: number, losses: number): number | null {
  const decided = wins + losses;
  return decided > 0 ? (100 * wins) / decided : null;
}
