/**
 * The report of games picked by hand. Reached only through `./index` (and so
 * only through the loader's dynamic `import()`).
 *
 * The summary and the game list come from the rows already in the page. When
 * each game's own pages are asked for (up to `SELECTED_DETAIL_MAX` games),
 * every picked game's `/api/game` and `/api/game/share` are read a few at a
 * time, and a game that cannot be read loses its own pages only, never the
 * report. Card images are looked up once for the whole file, every game's
 * shares merged (see `share/pdf/images.ts`); a card without one is a named
 * placeholder, as in a game's own report.
 */
import { fetchGameDetail, fetchGameShare, type AllGamesRow } from '../../api';
import { FONT_URLS } from '../../share/pdf/fontUrls';
import { loadReportImages, type ReportImages } from '../../share/pdf/images';
import type { GameShare } from '../../share/pdf/model';
import type { GamesReportScope } from '../gamesReportModel';
import type { SelectedGamesReportOptions } from '../selectedGames';
import { startDownload } from './download';
import { buildSelectedReportModel, selectedGamesToRead, type SelectedGameRead } from './selectedModel';
import { renderSelectedBlob } from './selectedRender';

/** Games read at once. */
export const READ_AT_ONCE = 4;

async function readGame(gameId: string): Promise<SelectedGameRead> {
  const [detail, share] = await Promise.all([fetchGameDetail(gameId), fetchGameShare<GameShare['facts'][string]>(gameId)]);
  return { detail, share };
}

/** Every game asked for, by id; a game that cannot be read is null, never an error. */
export async function readSelectedGames(gameIds: string[]): Promise<Map<string, SelectedGameRead | null>> {
  const reads = new Map<string, SelectedGameRead | null>();
  for (let start = 0; start < gameIds.length; start += READ_AT_ONCE) {
    await Promise.all(
      gameIds.slice(start, start + READ_AT_ONCE).map(async (gameId) => {
        try {
          reads.set(gameId, await readGame(gameId));
        } catch {
          // One unreadable game costs its pages, never the report.
          reads.set(gameId, null);
        }
      }),
    );
  }
  return reads;
}

/** One share for the image lookup: every game's card printings and urls, the first game's where two disagree. */
export function mergedShare(shares: GameShare[]): GameShare {
  const cards: GameShare['cards'] = {};
  for (const share of shares) {
    for (const [name, card] of Object.entries(share.cards ?? {})) cards[name] ??= card;
  }
  return { ...shares[0], cards };
}

/** Makes the report and starts its download. Throws an Error whose message can be shown as it is. */
export async function downloadSelectedGamesReport(rows: AllGamesRow[], scope: GamesReportScope, options: SelectedGamesReportOptions): Promise<void> {
  const wanted = selectedGamesToRead(rows, options).map((row) => row.game_id);
  const reads = wanted.length ? await readSelectedGames(wanted) : new Map<string, SelectedGameRead | null>();
  const model = buildSelectedReportModel(rows, scope, options, reads);
  const shares = model.games.map((game) => reads.get(game.gameId)?.share).filter((share): share is GameShare => Boolean(share));
  const images: ReportImages = shares.length
    ? await loadReportImages({ cards: model.images.cards, art: options.theme === 'dark' ? model.images.art : [] }, mergedShare(shares))
    : { cards: {}, art: {} };
  let blob: Blob;
  try {
    blob = await renderSelectedBlob(model, images, FONT_URLS);
  } catch (error) {
    throw new Error('Could not make the PDF. Please try again.', { cause: error });
  }
  startDownload(blob, model.list.fileName);
}
