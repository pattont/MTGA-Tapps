/**
 * Downloads a game's PDF report. The report maker (`share/pdf/`, with
 * @react-pdf/renderer and its fonts) is its own chunk, loaded here the first
 * time Download PDF is clicked: never with the dialog or the game page.
 */
import type { AiSavedReview } from '../api';
import type { ReportPalette } from './pdf/theme';
import { PDF_MAKER_NOT_LOADED, pdfMakerError } from '../staleBuild';

export interface GameReportOptions {
  theme: 'light' | 'dark';
  /** Wins in blue with `colorblind` (the dialog's Colors); left out, standard. */
  palette?: ReportPalette;
  hideOpponentName: boolean;
  /** The game's newest saved AI Coach answer, printed on its own pages; left out, the report has none. */
  review?: AiSavedReview | null;
  /** Every recorded game of the game's best-of-three match in one file (`<base>-match.pdf`); left out, the one game. */
  wholeMatch?: boolean;
  /** With `wholeMatch`: the other games' saved AI Coach answers, by game id. */
  matchReview?: AiSavedReview | null;
  otherReviews?: Record<string, AiSavedReview>;
}

export const PDF_NOT_LOADED = PDF_MAKER_NOT_LOADED;

/** Rejects with an Error whose message the dialog shows as it is. */
export async function downloadGameReport(gameId: string, options: GameReportOptions): Promise<void> {
  let report: typeof import('./pdf');
  try {
    report = await import('./pdf');
  } catch (error) {
    // A page left open across an update (it says so), or the dashboard gone.
    throw await pdfMakerError(error);
  }
  await report.downloadGameReport(gameId, options);
}
