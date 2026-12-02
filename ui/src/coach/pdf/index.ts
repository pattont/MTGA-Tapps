/**
 * The coach report PDF. Load this module only with a dynamic `import()`
 * (`coach/coachPdfLoader.ts`): it brings in @react-pdf/renderer, which stays
 * in its own chunk until a report is made.
 *
 * It draws the report from `/api/coach-report`'s payload in the page and
 * starts a download. With turn tables asked for, it reads each listed loss's
 * `/api/game` and `/api/game/share` from the dashboard. Nothing leaves this
 * computer: the report has no images and makes no outside request.
 */
import { fetchGameDetail, fetchGameShare } from '../../api';
import { FONT_URLS } from '../../share/pdf/fontUrls';
import { buildReportModel, type GameShare } from '../../share/pdf/model';
import type { CoachReportData } from '../coachApi';
import type { CoachTurnTable } from './CoachReport';
import { coachReportModel, type CoachLossRow, type CoachReportOptions } from './model';
import { renderCoachBlob } from './render';

export type { CoachReportOptions } from './model';

/** Turn tables are read this many games at a time. */
const READ_AT_ONCE = 4;

function startDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Each listed loss's turn table, in the report's order; a game that cannot be read is left out. */
async function readTurnTables(rows: CoachLossRow[], options: CoachReportOptions): Promise<CoachTurnTable[]> {
  const out: Array<CoachTurnTable | null> = new Array(rows.length).fill(null);
  for (let start = 0; start < rows.length; start += READ_AT_ONCE) {
    await Promise.all(
      rows.slice(start, start + READ_AT_ONCE).map(async (row, offset) => {
        try {
          const [detail, share] = await Promise.all([
            fetchGameDetail(row.gameId),
            fetchGameShare<GameShare['facts'][string]>(row.gameId),
          ]);
          const report = buildReportModel(detail, share, { theme: options.theme, hideOpponentName: options.hideNames });
          out[start + offset] = { heading: `${row.date} · vs ${row.opponent}`, report };
        } catch {
          // One unreadable game costs its table, never the report.
        }
      }),
    );
  }
  return out.filter((table): table is CoachTurnTable => table !== null);
}

/**
 * Makes the report and starts its download. Throws an Error whose message
 * can be shown to the user as it is.
 */
export async function downloadCoachReport(data: CoachReportData, options: CoachReportOptions): Promise<void> {
  const model = coachReportModel(data, options);
  const listed = model.losses.filter((row) => model.turnGameIds.includes(row.gameId));
  const turnTables = listed.length ? await readTurnTables(listed, options) : [];
  let blob: Blob;
  try {
    blob = await renderCoachBlob(model, turnTables, FONT_URLS);
  } catch (error) {
    throw new Error('Could not make the PDF. Please try again.', { cause: error });
  }
  startDownload(blob, model.fileName);
}
