/**
 * The PDF tab's This game | Whole match choice and the whole-match report's
 * summary words. Pure: the dialog, its drawing and the report (`share/pdf`)
 * all read them, so a match reads the same everywhere.
 */
import type { GameDetail, MatchGameRow } from '../api';
import { matchOutcome, matchScore } from '../matchResult';
import { matchGameText } from './shareGame';

export interface MatchChoice {
  /** This game's place in the match: "Game 2 of 3". */
  gameText: string;
  /** "3 games". */
  gamesText: string;
  /** The match's recorded games in game order (the game payload's `match_games`). */
  games: MatchGameRow[];
}

/**
 * The choice is offered only for a game of a best-of-three match with two or
 * more recorded games; null otherwise (Bo1, or a Bo3 with one game recorded),
 * and the PDF tab is then what it always was.
 */
export function matchChoiceOf(detail: Pick<GameDetail, 'game' | 'match_games'>): MatchChoice | null {
  if ((detail.game.best_of ?? 1) < 2) return null;
  const games = detail.match_games ?? [];
  if (games.length < 2) return null;
  const index = games.findIndex((row) => row.game_id === detail.game.game_id);
  if (index < 0) return null;
  return {
    gameText: matchGameText(detail) ?? `Game ${index + 1} of ${games.length}`,
    gamesText: `${games.length} games`,
    games,
  };
}

/** The whole match's file name, without the extension: the game's own base with `-match`. */
export function matchFileBase(gameBase: string): string {
  return `${gameBase}-match`;
}

export type MatchResult = 'win' | 'loss' | 'draw';

export interface MatchResultText {
  /** Null while the match has no result: level, or not finished. */
  result: MatchResult | null;
  /** "2–1": game wins – game losses. */
  score: string;
  /** "Match won 2–1", "Match lost", "Game score 1–1". */
  headline: string;
  /** A line under the headline when the stored result is not what the score says. */
  note: string | null;
}

const MATCH_WORDS: Record<MatchResult, string> = { win: 'won', loss: 'lost', draw: 'drawn' };

/**
 * How the match ended, from its games' outcomes and the result the tracker
 * stored for it (`/api/game/share` `match_result`). The stored result comes
 * first (`matchOutcome`, the rule the app's rollups use); without one, two
 * game wins end it (the tracker's `match_outcome`). Anything less is not a
 * result: a match still level, or not finished, says its game score only. A
 * stored result the score does not show (a player left after game 1) says the
 * match ended early, as Recent Games does (`matchScore`).
 */
export function matchResultText(outcomes: Array<string | null | undefined>, stored: string | null | undefined): MatchResultText {
  const wins = outcomes.filter((outcome) => outcome === 'win').length;
  const losses = outcomes.filter((outcome) => outcome === 'loss').length;
  const score = `${wins}–${losses}`;
  // With no game counts the rollup rule gives the stored result, or nothing.
  const saved = matchOutcome({ match_result: stored }, null) as MatchResult | null;
  if (saved) {
    const early = matchScore({ match_result: saved, match_wins: wins, match_losses: losses }).note !== null;
    return early
      ? { result: saved, score, headline: `Match ${MATCH_WORDS[saved]}`, note: `Game score ${score}: the match ended early.` }
      : { result: saved, score, headline: `Match ${MATCH_WORDS[saved]} ${score}`, note: null };
  }
  const byGames: MatchResult | null = wins >= 2 && wins > losses ? 'win' : losses >= 2 && losses > wins ? 'loss' : null;
  if (byGames) return { result: byGames, score, headline: `Match ${MATCH_WORDS[byGames]} ${score}`, note: null };
  return { result: null, score, headline: `Game score ${score}`, note: null };
}

/** A game's result in the summary: Won, Lost, Draw, No result. */
export function matchGameWord(outcome: string | null | undefined): string {
  if (outcome === 'win') return 'Won';
  if (outcome === 'loss') return 'Lost';
  if (outcome === 'draw') return 'Draw';
  return 'No result';
}

export interface MatchGameFacts {
  /** The game's number in the match. */
  number: number;
  outcome: string | null | undefined;
  /** On the play or on the draw; null when not known. */
  side: 'play' | 'draw' | null;
  /** The game's turns when its log agrees with them (`shareGame.turnFacts`); null otherwise. */
  turns: number | null;
  /** False when the game's details could not be read: it is listed, with no pages in the file. */
  available: boolean;
}

/** "Game 1 · Won · on the play · 9 turns"; "Game 3 · Lost · details not available". */
export function matchGameLine(facts: MatchGameFacts): string {
  const parts = [`Game ${facts.number}`, matchGameWord(facts.outcome)];
  if (!facts.available) return [...parts, 'details not available'].join(' · ');
  if (facts.side) parts.push(facts.side === 'play' ? 'on the play' : 'on the draw');
  if (facts.turns) parts.push(`${facts.turns} turn${facts.turns === 1 ? '' : 's'}`);
  return parts.join(' · ');
}
