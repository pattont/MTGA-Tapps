/**
 * The game report PDF. Load this module only with a dynamic `import()`:
 * it brings in @react-pdf/renderer, which stays in its own chunk until a
 * report is made.
 *
 *   const { downloadGameReport } = await import('../share/pdf');
 *   await downloadGameReport(gameId, { theme: 'dark', hideOpponentName: false });
 *
 * It reads `/api/game` and `/api/game/share`, fetches card images (see
 * images.ts) and the bundled fonts, draws the PDF in the page and starts a
 * download. A saved AI Coach answer comes in `options.review`, read by the
 * Share dialog (no AI request is ever made for the report). Nothing about the game leaves the machine: the only outside
 * requests are Scryfall's card images.
 */
import { GameNotFoundError, fetchGameDetail, fetchGameShare, type AiSavedReview } from '../../api';
import { FONT_URLS } from './fontUrls';
import { loadReportImages } from './images';
import { buildReportModel, type GameShare } from './model';
import { renderReportBlob } from './render';

export interface GameReportOptions {
  theme: 'light' | 'dark';
  hideOpponentName: boolean;
  /** The game's newest saved AI Coach answer, for its own pages; left out, the report has none. */
  review?: AiSavedReview | null;
}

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

/**
 * Makes the report for one game and starts its download. Throws an Error
 * whose message can be shown to the user as it is.
 */
export async function downloadGameReport(gameId: string, options: GameReportOptions): Promise<void> {
  let detail;
  let share: GameShare;
  try {
    [detail, share] = await Promise.all([fetchGameDetail(gameId), fetchGameShare<GameShare['facts'][string]>(gameId)]);
  } catch (error) {
    if (error instanceof Error && /^Dashboard API returned (\d+)/.test(error.message)) {
      throw new Error(`The dashboard could not read this game (error ${/(\d+)/.exec(error.message)?.[1]}).`, { cause: error });
    }
    if (error instanceof GameNotFoundError || (error instanceof Error && /^No recorded game/.test(error.message))) {
      throw new Error('This game is not in the tracker’s history.', { cause: error });
    }
    throw new Error('Could not reach the tracker’s dashboard to read this game.', { cause: error });
  }
  const model = buildReportModel(detail, share, options);
  const images = await loadReportImages(
    { cards: model.images.cards, art: options.theme === 'dark' ? model.images.art : [] },
    share,
  );
  let blob: Blob;
  try {
    blob = await renderReportBlob(model, images, FONT_URLS);
  } catch (error) {
    throw new Error('Could not make the PDF. Please try again.', { cause: error });
  }
  startDownload(blob, model.fileName);
}
