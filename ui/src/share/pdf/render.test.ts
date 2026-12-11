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
import { buildMatchReportModel } from './matchModel';
import { buildReportModel, type ReportOptions } from './model';
import { documentOf, matchDocumentOf } from './render';
import { baseDetail, baseShare, bo3Match, izzetDeckCards, longGame, LONG_NOTE, savedReview } from './testGames';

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

/** The document's title metadata, decoded from its UTF-16 string object. */
function titleOf(text: string): string {
  const ref = /\/Title (\d+) 0 R/.exec(text)?.[1];
  const start = text.indexOf(`${ref} 0 obj`);
  const body = text.slice(text.indexOf('(', start) + 1, text.indexOf(')\nendobj', start));
  const raw = body.replace(/\\([()\\])/g, '$1');
  const bytes = Uint8Array.from(raw, (ch) => ch.charCodeAt(0) & 0xff);
  return new TextDecoder('utf-16be').decode(bytes.slice(2));
}

describe('game report PDF', () => {
  it('draws a two-page report with the link on both pages', async () => {
    const out = await render();
    expect(new TextDecoder().decode(out.bytes.slice(0, 5))).toBe('%PDF-');
    expect(out.pages).toBe(2);
    expect(out.links).toBe(2);
    // The title metadata names the player's deck and the opponent: by name only when shown.
    expect(titleOf(out.text)).toBe('Game report – Izzet Spells vs Quillfeather');
    const hidden = await render(baseDetail(), baseShare(), { theme: 'light', hideOpponentName: true });
    expect(titleOf(hidden.text)).toBe('Game report – Izzet Spells vs Opponent');
    expect(hidden.text).not.toContain(Array.from('Quill', (ch) => `\u0000${ch}`).join(''));
  }, 30_000);

  it('keeps the page count with the deck curve line on page 1, in both themes and in Brawl', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const detail = baseDetail();
      detail.deck_cards = izzetDeckCards();
      const out = await render(detail, baseShare(), { theme, hideOpponentName: false });
      expect(out.pages).toBe(2);
      // A long note still breaks over the same pages.
      const note = () => {
        const game = baseDetail();
        game.annotation = { game_id: 'game-a', note: LONG_NOTE, tags: [] };
        return game;
      };
      const noted = note();
      noted.deck_cards = izzetDeckCards();
      const options = { theme, hideOpponentName: false };
      expect((await render(noted, baseShare(), options)).pages).toBe((await render(note(), baseShare(), options)).pages);
    }
    const plain = longGame(44);
    const withCurve = longGame(44);
    withCurve.detail.deck_cards = [
      { display_name: 'Niv-Mizzet, Parun', quantity: 1, type_category: 'Creature', deck_zone: 'commander' },
      ...(izzetDeckCards() ?? []).filter((card) => card.deck_zone === 'deck'),
    ];
    const dark = { theme: 'dark' as const, hideOpponentName: true };
    expect((await render(withCurve.detail, withCurve.share, dark)).pages).toBe((await render(plain.detail, plain.share, dark)).pages);
  }, 60_000);

  it('leaves out a turn table that runs past the game, and says so', async () => {
    const detail = baseDetail();
    detail.game.total_turns = 2;
    detail.opening_hand = [];
    detail.annotation = { game_id: 'game-a', note: '', tags: [] };
    // With the table it was two pages (the one-page test below has no timeline at all).
    const out = await render(detail);
    expect(out.pages).toBe(1);
    expect(out.links).toBe(1);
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

  it('puts the saved AI Coach answer on its own page between page 1 and the turn by turn, in both themes', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const out = await render(baseDetail(), baseShare(), { theme, hideOpponentName: true, review: savedReview() });
      expect(out.pages).toBe(3);
      expect(out.links).toBe(3);
    }
    const plain = await render(baseDetail(), baseShare(), {
      theme: 'light',
      hideOpponentName: false,
      review: savedReview({ status: 'plain', reply: null, text: LONG_NOTE }),
    });
    // A long plain answer runs on to a second page of its own.
    expect(plain.pages).toBe(4);
    expect(plain.links).toBe(4);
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

  it('draws a whole match in one file: the summary, then every game, in both themes', async () => {
    registerReportFonts(FONTS);
    for (const theme of ['light', 'dark'] as const) {
      const match = bo3Match(['win', 'loss', 'win']);
      const inputs = match.games.map((game, index) => ({
        row: match.rows[index],
        ...game,
        review: index === 1 ? savedReview({ game_id: 'game-2' }) : null,
      }));
      const model = buildMatchReportModel(inputs, 'game-2', { theme, hideOpponentName: true });
      const blob = await pdf(matchDocumentOf(model, { cards: {}, art: {} })).toBlob();
      const text = new TextDecoder('latin1').decode(new Uint8Array(await blob.arrayBuffer()));
      // Summary 1, game 1 two pages, game 2 three (its AI Coach answer), game 3 two.
      expect((text.match(/\/Type \/Page\b(?!s)/g) ?? []).length).toBe(8);
      expect((text.match(/\/URI \(https:\/\/tappstracker\.com\)/g) ?? []).length).toBe(8);
      expect(titleOf(text)).toBe('Match report – Izzet Spells vs Opponent');
    }
    // Two games, no answers: summary and two pages each.
    const two = bo3Match(['loss', 'loss']);
    const model = buildMatchReportModel(
      two.games.map((game, index) => ({ row: two.rows[index], ...game })),
      'game-1',
      { theme: 'light', hideOpponentName: false },
    );
    const blob = await pdf(matchDocumentOf(model, { cards: {}, art: {} })).toBlob();
    const text = new TextDecoder('latin1').decode(new Uint8Array(await blob.arrayBuffer()));
    expect((text.match(/\/Type \/Page\b(?!s)/g) ?? []).length).toBe(5);
    expect(titleOf(text)).toBe('Match report – Izzet Spells vs Quillfeather');
  }, 60_000);

  it('draws the colorblind palette, light and dark, one game with its AI Coach answer and a whole match', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const standard = await render(baseDetail(), baseShare(), { theme, hideOpponentName: true, review: savedReview() });
      const colorblind = await render(baseDetail(), baseShare(), { theme, palette: 'colorblind', hideOpponentName: true, review: savedReview() });
      expect(new TextDecoder().decode(colorblind.bytes.slice(0, 5))).toBe('%PDF-');
      expect(colorblind.pages).toBe(standard.pages);
      const match = bo3Match(['win', 'loss', 'win']);
      const model = buildMatchReportModel(
        match.games.map((game, index) => ({ row: match.rows[index], ...game })),
        'game-2',
        { theme, palette: 'colorblind', hideOpponentName: true },
      );
      const blob = await pdf(matchDocumentOf(model, { cards: {}, art: {} })).toBlob();
      const text = new TextDecoder('latin1').decode(new Uint8Array(await blob.arrayBuffer()));
      expect((text.match(/\/Type \/Page\b(?!s)/g) ?? []).length).toBe(7);
    }
  }, 60_000);
});
