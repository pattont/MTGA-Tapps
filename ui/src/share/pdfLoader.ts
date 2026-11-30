/**
 * Downloads a game's two-page PDF report. The report generator lives in
 * `share/pdf/` and is loaded only when a report is asked for; until it is
 * part of the build this rejects with a plain message the dialog shows.
 */
export interface GameReportOptions {
  theme: 'light' | 'dark';
  hideOpponentName: boolean;
}

export const PDF_NOT_AVAILABLE = 'The PDF report is not available yet.';

export async function downloadGameReport(gameId: string, options: GameReportOptions): Promise<void> {
  void gameId;
  void options;
  throw new Error(PDF_NOT_AVAILABLE);
}
