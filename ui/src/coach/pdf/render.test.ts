// @vitest-environment node
/**
 * Builds real deck report PDFs from the invented payload (fonts from the
 * files on disk) and checks they come out whole: a PDF, the page count, and
 * no link anywhere (the dashboard is on this computer only).
 */
import { pdf } from '@react-pdf/renderer';
import { describe, expect, it } from 'vitest';
import type { FontSources } from '../../share/pdf/fonts';
import { registerReportFonts } from '../../share/pdf/fonts';
import { buildReportModel } from '../../share/pdf/model';
import { baseDetail, baseShare } from '../../share/pdf/testGames';
import type { CoachTurnTable } from './CoachReport';
import { coachReportModel, type CoachReportOptions } from './model';
import { coachDocumentOf } from './render';
import { coachBothData, coachData } from './testData';

const file = (name: string) => decodeURIComponent(new URL(`../../share/pdf/fonts/${name}`, import.meta.url).pathname);
const FONTS: FontSources = {
  inter: { 400: file('inter-400.woff'), 600: file('inter-600.woff'), 700: file('inter-700.woff'), 800: file('inter-800.woff') },
  mana: file('mana-cost.woff'),
};

async function render(options: Partial<CoachReportOptions> = {}, turnTables: CoachTurnTable[] = [], data = coachData()) {
  registerReportFonts(FONTS);
  const model = coachReportModel(data, {
    theme: 'light',
    hideNames: true,
    include: { summary: true, losses: 'all', turnTables: false },
    fileBase: 'x',
    madeAt: new Date(2026, 11, 1),
    ...options,
  });
  const blob = await pdf(coachDocumentOf(model, turnTables)).toBlob();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const text = new TextDecoder('latin1').decode(bytes);
  return { bytes, text, pages: (text.match(/\/Type \/Page\b(?!s)/g) ?? []).length };
}

describe('deck report PDF', () => {
  it('draws page 1 and the losses page, light and dark, with no link', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const out = await render({ theme });
      expect(new TextDecoder().decode(out.bytes.slice(0, 5))).toBe('%PDF-');
      expect(out.bytes.length).toBeGreaterThan(10_000);
      expect(out.pages).toBe(2);
      expect(out.text).not.toContain('/URI');
    }
  }, 30_000);

  it('is one page with the losses left out', async () => {
    const out = await render({ include: { summary: true, losses: 'none', turnTables: false } });
    expect(out.pages).toBe(1);
  }, 30_000);

  it('adds a loss turn by turn after the losses', async () => {
    const report = buildReportModel(baseDetail(), baseShare(), { theme: 'dark', hideOpponentName: true });
    const out = await render({ theme: 'dark', include: { summary: true, losses: 'notes', turnTables: true } }, [
      { heading: '22 Nov · vs Rakdos Aggro', report },
    ]);
    expect(out.pages).toBeGreaterThanOrEqual(3);
    expect(out.text).not.toContain('/URI');
  }, 30_000);

  it('draws wins and losses together, light and dark, with no link', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const out = await render({ theme, include: { summary: true, losses: 'all', turnTables: false, results: 'both' } }, [], coachBothData());
      expect(new TextDecoder().decode(out.bytes.slice(0, 5))).toBe('%PDF-');
      expect(out.pages).toBeGreaterThanOrEqual(2);
      expect(out.text).not.toContain('/URI');
    }
  }, 30_000);

  it('draws the wins alone', async () => {
    const out = await render({ include: { summary: true, losses: 'all', turnTables: false, results: 'wins' } }, [], coachBothData());
    expect(out.pages).toBe(2);
  }, 30_000);
});
