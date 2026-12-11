// @vitest-environment node
/**
 * Builds real games report PDFs from invented rows (fonts from the files on
 * disk) and checks they come out whole: a PDF, the page count, no link
 * anywhere, and a long history made in a few seconds.
 */
import { pdf } from '@react-pdf/renderer';
import { describe, expect, it } from 'vitest';
import type { FontSources } from '../../share/pdf/fonts';
import { registerReportFonts } from '../../share/pdf/fonts';
import { gamesReportModel, listPageCount, selectGames, type GamesReportOptions, type GamesReportScope } from '../gamesReportModel';
import { gameRow, gameRows, matchHistory } from '../testRows';
import { gamesDocumentOf } from './render';

const file = (name: string) => decodeURIComponent(new URL(`../../share/pdf/fonts/${name}`, import.meta.url).pathname);
const FONTS: FontSources = {
  inter: { 400: file('inter-400.woff'), 600: file('inter-600.woff'), 700: file('inter-700.woff'), 800: file('inter-800.woff') },
  mana: file('mana-cost.woff'),
};

type Rows = ReturnType<typeof gameRows>;

/** `count` Bo1 games in December, newer than every game of `matchHistory`. */
function soloGames(count: number): Rows {
  return Array.from({ length: count }, (_, index) =>
    gameRow(index, {
      game_id: `solo-${index}`,
      match_id: `solo-${index}`,
      best_of: 1,
      game_number: 1,
      format_label: 'Historic Best-of-1',
      started_at: `2026-12-${String(1 + Math.floor(index / 10)).padStart(2, '0')}T${String(8 + (index % 10)).padStart(2, '0')}:00:00`,
    }),
  );
}

async function render(count: number, options: Partial<GamesReportOptions> = {}, pick?: (rows: Rows) => { rows: Rows; scope: GamesReportScope }, history: (count: number) => Rows = gameRows) {
  registerReportFonts(FONTS);
  const picked = pick ? pick(history(count)) : { rows: history(count), scope: { days: 30 } };
  const model = gamesReportModel(picked.rows, picked.scope, {
    theme: 'light',
    hideNames: true,
    include: { summary: true, games: true },
    fileBase: 'x',
    madeAt: new Date(2026, 11, 1),
    ...options,
  });
  const blob = await pdf(gamesDocumentOf(model)).toBlob();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const text = new TextDecoder('latin1').decode(bytes);
  return { bytes, text, rows: picked.rows, games: picked.rows.length, pages: (text.match(/\/Type \/Page\b(?!s)/g) ?? []).length };
}

describe('games report PDF', () => {
  it('draws the summary and every game, light and dark, with no link', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const out = await render(60, { theme });
      expect(new TextDecoder().decode(out.bytes.slice(0, 5))).toBe('%PDF-');
      expect(out.bytes.length).toBeGreaterThan(10_000);
      expect(out.pages).toBe(1 + listPageCount(out.rows, false));
      expect(out.text).not.toContain('/URI');
    }
  }, 60_000);

  it('makes the list alone, names shown, and the summary alone', async () => {
    const list = await render(60, { hideNames: false, include: { summary: false, games: true } });
    expect(list.pages).toBe(listPageCount(list.rows, true));
    expect((await render(60, { include: { summary: true, games: false } })).pages).toBe(1);
  }, 60_000);

  it('makes a wins-only report and a newest-N losses report, every page whole', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const wins = await render(300, { theme }, (rows) => ({ rows: selectGames(rows, 'win', null).rows, scope: { days: 30, result: 'win' } }));
      expect(wins.games).toBeGreaterThan(100);
      expect(wins.pages).toBe(1 + listPageCount(wins.rows, false));
      const newest = await render(300, { theme, hideNames: false }, (rows) => {
        const picked = selectGames(rows, 'loss', 100);
        return { rows: picked.rows, scope: { result: 'loss', cut: picked.cut } };
      });
      expect(newest.games).toBe(100);
      expect(newest.pages).toBe(1 + listPageCount(newest.rows, false));
    }
  }, 60_000);

  it('groups many Best-of-3 matches, whole at page boundaries, light and dark, names hidden and shown', async () => {
    // Each count puts match groups at page feet differently; every page must hold what the model gave it.
    for (const theme of ['light', 'dark'] as const) {
      for (const count of [47, 95, 152, 301]) {
        for (const summary of [true, false]) {
          const out = await render(count, { theme, hideNames: count % 2 === 0, include: { summary, games: true } }, undefined, matchHistory);
          expect(out.pages).toBe((summary ? 1 : 0) + listPageCount(out.rows, !summary));
        }
      }
      // Full pages: 48 (then 50) Bo1 games newer than every match, so page 1 is full to its last row and a match opens page 2.
      for (const solo of [48, 46, 98]) {
        const full = await render(solo, { theme }, (rows) => ({ rows: [...soloGames(solo), ...rows.slice(0, 40)], scope: {} }), () => matchHistory(40));
        expect(full.pages).toBe(1 + listPageCount(full.rows, false));
      }
      const losses = await render(200, { theme, hideNames: false }, (rows) => ({ rows: selectGames(rows, 'loss', null).rows, scope: { days: 30, result: 'loss' } }), matchHistory);
      expect(losses.pages).toBe(1 + listPageCount(losses.rows, false));
      const newest = await render(200, { theme }, (rows) => {
        const picked = selectGames(rows, 'both', 50);
        return { rows: picked.rows, scope: { cut: picked.cut } };
      }, matchHistory);
      expect(newest.pages).toBe(1 + listPageCount(newest.rows, false));
    }
  }, 120_000);

  it('makes 1,400 games in a few seconds', async () => {
    await render(5);
    const started = performance.now();
    const out = await render(1400, { theme: 'dark' });
    const seconds = (performance.now() - started) / 1000;
    console.info(`games report: 1,400 games, ${out.pages} pages, ${(out.bytes.length / 1024).toFixed(0)} KB in ${seconds.toFixed(2)} s`);
    expect(out.pages).toBe(1 + listPageCount(out.rows, false));
    expect(seconds).toBeLessThan(30);
  }, 120_000);

  it('draws the colorblind palette, light and dark', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const out = await render(60, { theme, palette: 'colorblind' });
      expect(new TextDecoder().decode(out.bytes.slice(0, 5))).toBe('%PDF-');
      expect(out.pages).toBe(1 + listPageCount(out.rows, false));
    }
  }, 60_000);
});
