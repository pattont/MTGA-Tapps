/**
 * Downloads a game's PDF report. The report maker (`share/pdf/`, with
 * @react-pdf/renderer and its fonts) is its own chunk, loaded here the first
 * time Download PDF is clicked: never with the dialog or the game page.
 */
import type { AiSavedReview } from '../api';

export interface GameReportOptions {
  theme: 'light' | 'dark';
  hideOpponentName: boolean;
  /** The game's newest saved AI Coach answer, printed on its own pages; left out, the report has none. */
  review?: AiSavedReview | null;
}

export const PDF_NOT_LOADED = 'Could not load the PDF maker. Reload the page and try again.';

/** Rejects with an Error whose message the dialog shows as it is. */
export async function downloadGameReport(gameId: string, options: GameReportOptions): Promise<void> {
  let report: typeof import('./pdf');
  try {
    report = await import('./pdf');
  } catch (error) {
    // A stale page after an update, or the dashboard gone.
    throw new Error(PDF_NOT_LOADED, { cause: error });
  }
  await report.downloadGameReport(gameId, options);
}
