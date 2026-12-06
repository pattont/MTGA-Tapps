/**
 * Downloads a deck report. The report maker (`coach/pdf/`, with
 * @react-pdf/renderer and its fonts) is its own chunk, loaded here the first
 * time Download PDF is clicked: never with the dialog or the page. This is
 * the only import of it.
 */
import type { CoachReportData } from './coachApi';
import { PDF_MAKER_NOT_LOADED, pdfMakerError } from '../staleBuild';
import type { CoachReportOptions } from './pdf/model';

export type { CoachReportOptions } from './pdf/model';

export const COACH_PDF_NOT_LOADED = PDF_MAKER_NOT_LOADED;

/** Rejects with an Error whose message the dialog shows as it is. */
export async function downloadCoachReport(data: CoachReportData, options: CoachReportOptions): Promise<void> {
  let report: typeof import('./pdf');
  try {
    report = await import('./pdf');
  } catch (error) {
    // A page left open across an update (it says so), or the dashboard gone.
    throw await pdfMakerError(error);
  }
  await report.downloadCoachReport(data, options);
}
