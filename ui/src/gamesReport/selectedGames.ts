/**
 * The Games Report of games picked by hand (the Review page's selection and
 * All Games' Edit selection): its words, its scope and file name, and the
 * order each game's own pages follow. Pure: no React, no fetching.
 */
import type { AiSavedReview, AllGamesRow } from '../api';
import { periodText } from '../coach/pdf/model';
import { gamesReportFileBase, listGameOrder, newestFirst, type GamesReportOptions, type GamesReportScope } from './gamesReportModel';

/** Each game's own pages (page 1, AI Coach, turn by turn) are offered up to this many picked games. */
export const SELECTED_DETAIL_MAX = 25;

/** What a selected-games report holds, on top of the Games Report's own choices. */
export interface SelectedGamesReportOptions extends GamesReportOptions {
  include: GamesReportOptions['include'] & {
    /** Each game's own pages after the list: its page 1, saved AI Coach answer and turn by turn. */
    gamePages: boolean;
    /** With `gamePages`: each game's turn-by-turn table. */
    turns: boolean;
  };
  /** With `gamePages`: the saved AI Coach answers to print, by game id; a game left out has none. */
  reviews?: Record<string, AiSavedReview>;
}

function plural(value: number, word: string, many = `${word}s`): string {
  return `${value.toLocaleString('en-US')} ${value === 1 ? word : many}`;
}

/** Whether each game's own pages can be offered for this many picked games. */
export function detailOffered(count: number): boolean {
  return count > 0 && count <= SELECTED_DETAIL_MAX;
}

/** The plain line in place of the option's words when too many games are picked. */
export function detailLimitText(count: number): string {
  return `Offered for up to ${SELECTED_DETAIL_MAX} games; ${count.toLocaleString('en-US')} are selected.`;
}

/** The saved AI Coach answers option's words: how many of the picked games have one. */
export function answersText(answered: number, total: number): string {
  if (total === 1) return 'Saved for this game, after its first page';
  if (answered >= total) return `Saved for ${total === 2 ? 'both' : `all ${total}`} games, each after its game's first page`;
  return `Saved for ${answered} of the ${total} games, each after its game's first page`;
}

/** The deck every picked game used, or null when they used more than one (or none is named). */
export function sharedDeck(rows: AllGamesRow[]): string | null {
  const decks = new Set(rows.map((row) => row.deck_name));
  const [only] = decks;
  return decks.size === 1 && only ? only : null;
}

/** The report's scope: how many were picked, and the deck when every one used the same. */
export function selectedScope(rows: AllGamesRow[]): GamesReportScope {
  const deck = sharedDeck(rows);
  return deck ? { picked: rows.length, deck } : { picked: rows.length };
}

/** `games-<deck>-selected-4-<yyyy-mm-dd>`: the newest picked game's day. */
export function selectedFileBase(rows: AllGamesRow[]): string {
  return gamesReportFileBase(rows, selectedScope(rows));
}

/** "3 losses, 1 win", the most first; "a loss" for one game. Draws and unfinished games as the report words them. */
function resultsText(rows: AllGamesRow[]): string {
  const counts = { win: 0, loss: 0, draw: 0, unfinished: 0 };
  for (const row of rows) {
    if (row.outcome === 'win' || row.outcome === 'loss' || row.outcome === 'draw') counts[row.outcome] += 1;
    else counts.unfinished += 1;
  }
  if (rows.length === 1) {
    if (counts.win) return 'a win';
    if (counts.loss) return 'a loss';
    if (counts.draw) return 'a draw';
    return 'unfinished';
  }
  const parts: Array<[number, string]> = [
    [counts.win, plural(counts.win, 'win')],
    [counts.loss, plural(counts.loss, 'loss', 'losses')],
    [counts.draw, plural(counts.draw, 'draw')],
    [counts.unfinished, `${counts.unfinished.toLocaleString('en-US')} unfinished`],
  ];
  return parts
    .filter(([value]) => value > 0)
    .sort((a, b) => b[0] - a[0])
    .map(([, text]) => text)
    .join(', ');
}

/**
 * The dialog's line: "4 selected games: 3 losses, 1 win · 12 Oct – 1 Dec 2026",
 * one day when every game is of the same day.
 */
export function selectedLine(rows: AllGamesRow[]): string {
  if (!rows.length) return 'No games selected.';
  const ordered = newestFirst(rows);
  const span = periodText(ordered[ordered.length - 1].started_at, ordered[0].started_at);
  return [`${plural(rows.length, 'selected game')}: ${resultsText(rows)}`, span].filter(Boolean).join(' · ');
}

/** The picked rows in the order each game's own pages follow: the game list's own order. */
export function gamePagesOrder(rows: AllGamesRow[]): AllGamesRow[] {
  const byId = new Map(rows.map((row) => [row.game_id, row]));
  return listGameOrder(rows)
    .map((gameId) => byId.get(gameId))
    .filter((row): row is AllGamesRow => Boolean(row));
}
