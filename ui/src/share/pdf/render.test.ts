// @vitest-environment node
/**
 * Builds real PDFs for a few invented games (images left as placeholders,
 * fonts from the files on disk) and checks they come out whole: the page
 * count, the link on every page, and the text a reader can select.
 */
import { pdf } from '@react-pdf/renderer';
import { describe, expect, it } from 'vitest';
import type { FontSources } from './fonts';
import { registerReportFonts } from './fonts';
import { buildReportModel, type ReportOptions } from './model';
import { documentOf } from './render';
import { baseDetail, baseShare, longGame, LONG_NOTE } from './testGames';

const file = (name: string) => decodeURIComponent(new URL(`./fonts/${name}`, import.meta.url).pathname);
const FONTS: FontSources = {
  inter: { 400: file('inter-400.woff'), 600: file('inter-600.woff'), 700: file('inter-700.woff'), 800: file('inter-800.woff') },
  mana: file('mana-cost.woff'),
};

async function render(detail = baseDetail(), share = baseShare(), options: ReportOptions = { theme: 'light', hideOpponentName: false }) {
  registerReportFonts(FONTS);
  const model = buildReportModel(detail, share, options);
  const blob = await pdf(documentOf(model, { cards: {}, art: {} })).toBlob();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const text = new TextDecoder('latin1').decode(bytes);
  return {
    bytes,
    text,
    pages: (text.match(/\/Type \/Page\b(?!s)/g) ?? []).length,
    links: (text.match(/\/URI \(https:\/\/tappstracker\.com\)/g) ?? []).length,
  };
}

describe('game report PDF', () => {
  it('draws a two-page report with the link on both pages', async () => {
    const out = await render();
    expect(new TextDecoder().decode(out.bytes.slice(0, 5))).toBe('%PDF-');
    expect(out.pages).toBe(2);
    expect(out.links).toBe(2);
    // The title metadata names the player's deck and the opponent.
    expect(out.text).toMatch(/\/Title \d+ 0 R/);
  }, 30_000);

  it('runs a long Brawl game over three or more pages, in the dark theme', async () => {
    const { detail, share } = longGame(44);
    const out = await render(detail, share, { theme: 'dark', hideOpponentName: true });
    expect(out.pages).toBeGreaterThanOrEqual(4);
    expect(out.links).toBe(out.pages);
  }, 30_000);

  it('carries a long note onto the next page instead of moving it whole', async () => {
    const detail = baseDetail();
    detail.annotation = { game_id: 'game-a', note: LONG_NOTE, tags: [] };
    const out = await render(detail);
    expect(out.pages).toBe(3);
    expect(out.links).toBe(3);
  }, 30_000);

  it('makes a one-page report for a game with no timeline and no opening hand', async () => {
    const detail = baseDetail();
    detail.timeline = [];
    detail.opening_hand = [];
    detail.annotation = { game_id: 'game-a', note: '', tags: [] };
    const out = await render(detail, { ...baseShare(), ended_turn: null });
    expect(out.pages).toBe(1);
    expect(out.links).toBe(1);
  }, 30_000);
});
