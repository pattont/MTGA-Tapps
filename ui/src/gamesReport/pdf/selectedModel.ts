/**
 * The selected-games report's view model: the Games Report's model over
 * exactly the picked games, then each game's own report model
 * (`share/pdf/model.buildReportModel`, unchanged, so a game reads here as in
 * its own report) in the game list's order. Pure: no React, no fetching. A
 * game whose details could not be read keeps its row in the list and has no
 * pages.
 */
import type { AllGamesRow, GameDetail } from '../../api';
import { buildReportModel, type GameShare, type ReportModel } from '../../share/pdf/model';
import { gamesReportModel, type GamesReportModel, type GamesReportScope } from '../gamesReportModel';
import { detailOffered, gamePagesOrder, type SelectedGamesReportOptions } from '../selectedGames';

/** One picked game's payloads, as read for its pages. */
export interface SelectedGameRead {
  detail: GameDetail;
  share: GameShare;
}

/** One game's own pages. */
export interface SelectedGamePages {
  gameId: string;
  /** Its place in the game list's order, from 1. */
  number: number;
  /** How many games were picked. */
  of: number;
  report: ReportModel;
  /** Its turn-by-turn table is drawn: ticked, and the game has one. */
  turns: boolean;
}

export interface SelectedReportModel {
  /** The summary page and the game list, over every picked game. */
  list: GamesReportModel;
  /** The games with pages, in the list's order. */
  games: SelectedGamePages[];
  /** The places (from 1) of games whose pages were asked for but could not be read. */
  missing: number[];
  /** Every card whose image any game's pages draw. */
  images: { cards: string[]; art: string[] };
}

/** The games whose pages are read, in the list's order: none unless asked for and within the limit. */
export function selectedGamesToRead(rows: AllGamesRow[], options: SelectedGamesReportOptions): AllGamesRow[] {
  return options.include.gamePages && detailOffered(rows.length) ? gamePagesOrder(rows) : [];
}

/** "1", "1 and 3", "1, 2 and 3". */
function numbers(list: number[]): string {
  return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/** Page 1's last line, with each game's pages after the list and any game that could not be read. */
function followLineOf(base: string, pages: number, missing: number[], of: number): string {
  if (!pages && !missing.length) return base;
  const parts = [base];
  if (pages) parts.push("Then each game's own pages, in the same order.");
  if (missing.length) {
    parts.push(
      `${missing.length === 1 ? 'Game' : 'Games'} ${numbers(missing)} of ${of} in the list could not be read, so ${missing.length === 1 ? 'it has' : 'they have'} no pages here.`,
    );
  }
  return parts.join(' ');
}

/**
 * Builds the report from the picked rows and the payloads read for the games
 * whose pages were asked for (`reads`, by game id; a game missing or null
 * could not be read).
 */
export function buildSelectedReportModel(
  rows: AllGamesRow[],
  scope: GamesReportScope,
  options: SelectedGamesReportOptions,
  reads: ReadonlyMap<string, SelectedGameRead | null>,
): SelectedReportModel {
  const base = gamesReportModel(rows, scope, options);
  const games: SelectedGamePages[] = [];
  const missing: number[] = [];
  const order = selectedGamesToRead(rows, options);
  order.forEach((row, index) => {
    const number = index + 1;
    const read = reads.get(row.game_id) ?? null;
    let report: ReportModel | null = null;
    if (read) {
      try {
        report = buildReportModel(read.detail, read.share, {
          theme: options.theme,
          palette: options.palette,
          hideOpponentName: options.hideNames,
          review: options.reviews?.[row.game_id] ?? null,
        });
      } catch {
        // A payload the report cannot draw costs the game its pages, never the report.
        report = null;
      }
    }
    if (!report) {
      missing.push(number);
      return;
    }
    games.push({ gameId: row.game_id, number, of: rows.length, report, turns: options.include.turns && report.turns.length > 0 });
  });
  return {
    list: { ...base, followLine: followLineOf(base.followLine, games.length, missing, rows.length) },
    games,
    missing,
    images: {
      cards: [...new Set(games.flatMap((game) => game.report.images.cards))],
      art: [...new Set(games.flatMap((game) => game.report.images.art))],
    },
  };
}
