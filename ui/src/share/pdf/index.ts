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
 *
 * With `wholeMatch`, a game of a best-of-three match with two or more
 * recorded games makes one file of the whole match: the other games'
 * `/api/game` and `/api/game/share` are read too, a few at a time, and a game
 * that cannot be read is listed in the summary without pages. Their saved AI
 * Coach answers come in `options.otherReviews`, read by the dialog.
 */
import { GameNotFoundError, fetchGameDetail, fetchGameShare, type AiSavedReview, type GameDetail } from '../../api';
import { matchChoiceOf } from '../matchReport';
import { FONT_URLS } from './fontUrls';
import { loadReportImages } from './images';
import { buildMatchReportModel, type MatchGameInput } from './matchModel';
import { buildReportModel, type GameShare } from './model';
import { renderMatchBlob, renderReportBlob } from './render';
import type { ReportPalette } from './theme';

export interface GameReportOptions {
  theme: 'light' | 'dark';
  /** Wins in blue with `colorblind`; left out, standard. */
  palette?: ReportPalette;
  hideOpponentName: boolean;
  /** The game's newest saved AI Coach answer, for its own pages; left out, the report has none. */
  review?: AiSavedReview | null;
  /** Every recorded game of the game's best-of-three match in one file; left out, the one game. */
  wholeMatch?: boolean;
  /** With `wholeMatch`: the other games' saved AI Coach answers, by game id; a game left out has none. */
  matchReview?: AiSavedReview | null;
  otherReviews?: Record<string, AiSavedReview>;
}

/** The other games of a match are read this many at a time. */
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

/**
 * Makes the report for one game and starts its download. Throws an Error
 * whose message can be shown to the user as it is.
 */
type GameRead = { detail: GameDetail; share: GameShare };

async function readGame(gameId: string): Promise<GameRead> {
  return Promise.all([fetchGameDetail(gameId), fetchGameShare<GameShare['facts'][string]>(gameId)]).then(([detail, share]) => ({ detail, share }));
}

/** The other games of the match, in the order asked; a game that cannot be read is null, never an error. */
async function readOthers(gameIds: string[]): Promise<Array<GameRead | null>> {
  const out: Array<GameRead | null> = new Array(gameIds.length).fill(null);
  for (let start = 0; start < gameIds.length; start += READ_AT_ONCE) {
    await Promise.all(
      gameIds.slice(start, start + READ_AT_ONCE).map(async (gameId, offset) => {
        try {
          out[start + offset] = await readGame(gameId);
        } catch {
          // One unreadable game costs its pages, never the report.
        }
      }),
    );
  }
  return out;
}

/** One share for the image lookup: every game's card printings and urls, the first game's where two disagree. */
function mergedShare(shares: GameShare[]): GameShare {
  const cards: GameShare['cards'] = {};
  for (const share of shares) {
    for (const [name, card] of Object.entries(share.cards ?? {})) cards[name] ??= card;
  }
  return { ...shares[0], cards };
}

async function draw(make: () => Promise<Blob>): Promise<Blob> {
  try {
    return await make();
  } catch (error) {
    throw new Error('Could not make the PDF. Please try again.', { cause: error });
  }
}

async function downloadMatchReport(read: GameRead, options: GameReportOptions): Promise<boolean> {
  const choice = matchChoiceOf(read.detail);
  if (!choice) return false;
  const others = choice.games.filter((row) => row.game_id !== read.detail.game.game_id).map((row) => row.game_id);
  const found = await readOthers(others);
  const byId = new Map(others.map((gameId, index) => [gameId, found[index]]));
  const inputs: MatchGameInput[] = choice.games.map((row) => {
    if (row.game_id === read.detail.game.game_id) return { row, ...read, review: options.review ?? null };
    const other = byId.get(row.game_id) ?? null;
    return { row, detail: other?.detail ?? null, share: other?.share ?? null, review: options.otherReviews?.[row.game_id] ?? null };
  });
  const model = buildMatchReportModel(inputs, read.detail.game.game_id, { matchReview: options.matchReview, theme: options.theme, palette: options.palette, hideOpponentName: options.hideOpponentName });
  const shares = inputs.map((input) => input.share).filter((share): share is GameShare => share !== null);
  const images = await loadReportImages(
    { cards: model.images.cards, art: options.theme === 'dark' ? model.images.art : [] },
    mergedShare(shares),
  );
  const blob = await draw(() => renderMatchBlob(model, images, FONT_URLS));
  startDownload(blob, model.fileName);
  return true;
}

/**
 * Makes the report for one game (or its whole match, with `wholeMatch`) and
 * starts its download. Throws an Error whose message can be shown to the
 * user as it is.
 */
export async function downloadGameReport(gameId: string, options: GameReportOptions): Promise<void> {
  let read: GameRead;
  try {
    read = await readGame(gameId);
  } catch (error) {
    if (error instanceof Error && /^Dashboard API returned (\d+)/.test(error.message)) {
      throw new Error(`The dashboard could not read this game (error ${/(\d+)/.exec(error.message)?.[1]}).`, { cause: error });
    }
    if (error instanceof GameNotFoundError || (error instanceof Error && /^No recorded game/.test(error.message))) {
      throw new Error('This game is not in the tracker’s history.', { cause: error });
    }
    throw new Error('Could not reach the tracker’s dashboard to read this game.', { cause: error });
  }
  // A game that is not part of a match with two recorded games makes its own report.
  if (options.wholeMatch && (await downloadMatchReport(read, options))) return;
  const { detail, share } = read;
  const model = buildReportModel(detail, share, options);
  const images = await loadReportImages(
    { cards: model.images.cards, art: options.theme === 'dark' ? model.images.art : [] },
    share,
  );
  const blob = await draw(() => renderReportBlob(model, images, FONT_URLS));
  startDownload(blob, model.fileName);
}
