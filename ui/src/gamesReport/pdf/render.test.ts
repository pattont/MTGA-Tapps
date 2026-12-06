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
import { gameRows } from '../testRows';
import { gamesDocumentOf } from './render';

const file = (name: string) => decodeURIComponent(new URL(`../../share/pdf/fonts/${name}`, import.meta.url).pathname);
const FONTS: FontSources = {
  inter: { 400: file('inter-400.woff'), 600: file('inter-600.woff'), 700: file('inter-700.woff'), 800: file('inter-800.woff') },
  mana: file('mana-cost.woff'),
};

async function render(count: number, options: Partial<GamesReportOptions> = {}, pick?: (rows: ReturnType<typeof gameRows>) => { rows: ReturnType<typeof gameRows>; scope: GamesReportScope }) {
  registerReportFonts(FONTS);
  const picked = pick ? pick(gameRows(count)) : { rows: gameRows(count), scope: { days: 30 } };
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
  return { bytes, text, games: picked.rows.length, pages: (text.match(/\/Type \/Page\b(?!s)/g) ?? []).length };
}

describe('games report PDF', () => {
  it('draws the summary and every game, light and dark, with no link', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const out = await render(60, { theme });
      expect(new TextDecoder().decode(out.bytes.slice(0, 5))).toBe('%PDF-');
      expect(out.bytes.length).toBeGreaterThan(10_000);
      expect(out.pages).toBe(1 + listPageCount(60, false));
      expect(out.text).not.toContain('/URI');
    }
  }, 60_000);

  it('makes the list alone, names shown, and the summary alone', async () => {
    expect((await render(60, { hideNames: false, include: { summary: false, games: true } })).pages).toBe(listPageCount(60, true));
    expect((await render(60, { include: { summary: true, games: false } })).pages).toBe(1);
  }, 60_000);

  it('makes a wins-only report and a newest-N losses report, every page whole', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const wins = await render(300, { theme }, (rows) => ({ rows: selectGames(rows, 'win', null).rows, scope: { days: 30, result: 'win' } }));
      expect(wins.games).toBeGreaterThan(100);
      expect(wins.pages).toBe(1 + listPageCount(wins.games, false));
      const newest = await render(300, { theme, hideNames: false }, (rows) => {
        const picked = selectGames(rows, 'loss', 100);
        return { rows: picked.rows, scope: { result: 'loss', cut: picked.cut } };
      });
      expect(newest.games).toBe(100);
      expect(newest.pages).toBe(1 + listPageCount(100, false));
    }
  }, 60_000);

  it('makes 1,400 games in a few seconds', async () => {
    await render(5);
    const started = performance.now();
    const out = await render(1400, { theme: 'dark' });
    const seconds = (performance.now() - started) / 1000;
    console.info(`games report: 1,400 games, ${out.pages} pages, ${(out.bytes.length / 1024).toFixed(0)} KB in ${seconds.toFixed(2)} s`);
    expect(out.pages).toBe(1 + listPageCount(1400, false));
    expect(seconds).toBeLessThan(30);
  }, 120_000);
});
