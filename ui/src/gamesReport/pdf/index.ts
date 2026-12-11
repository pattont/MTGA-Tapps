/**
 * The games report PDF. Load this module only with a dynamic `import()`
 * (`gamesReport/gamesReportPdfLoader.ts`): it brings in @react-pdf/renderer,
 * which stays in its own chunk until a report is made.
 *
 * It draws the report from the All Games rows already in the page and starts
 * a download. It asks the dashboard for nothing and makes no outside request:
 * the report has no images and no links.
 *
 * `downloadSelectedGamesReport` (./selected) makes the report of games picked
 * by hand, which can add each game's own pages: those read the games and
 * their card images, as a game's own report does.
 */
import type { AllGamesRow } from '../../api';
import { FONT_URLS } from '../../share/pdf/fontUrls';
import { gamesReportModel, type GamesReportOptions, type GamesReportScope } from '../gamesReportModel';
import { startDownload } from './download';
import { renderGamesBlob } from './render';

export { downloadSelectedGamesReport } from './selected';

/** Makes the report and starts its download. Throws an Error whose message can be shown as it is. */
export async function downloadGamesReport(rows: AllGamesRow[], scope: GamesReportScope, options: GamesReportOptions): Promise<void> {
  const model = gamesReportModel(rows, scope, options);
  let blob: Blob;
  try {
    blob = await renderGamesBlob(model, FONT_URLS);
  } catch (error) {
    throw new Error('Could not make the PDF. Please try again.', { cause: error });
  }
  startDownload(blob, model.fileName);
}
