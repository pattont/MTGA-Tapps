/**
 * Downloads a games report. The report maker (`gamesReport/pdf/`, with
 * @react-pdf/renderer and its fonts) is its own chunk, loaded here the first
 * time Download PDF is clicked: never with the dialog or the page. This is
 * the only import of it.
 */
import type { AllGamesRow } from '../api';
import type { GamesReportOptions, GamesReportScope } from './gamesReportModel';
import { PDF_MAKER_NOT_LOADED, pdfMakerError } from '../staleBuild';

export const GAMES_PDF_NOT_LOADED = PDF_MAKER_NOT_LOADED;

/** Rejects with an Error whose message the dialog shows as it is. */
export async function downloadGamesReport(rows: AllGamesRow[], scope: GamesReportScope, options: GamesReportOptions): Promise<void> {
  let report: typeof import('./pdf');
  try {
    report = await import('./pdf');
  } catch (error) {
    // A page left open across an update (it says so), or the dashboard gone.
    throw await pdfMakerError(error);
  }
  await report.downloadGamesReport(rows, scope, options);
}
