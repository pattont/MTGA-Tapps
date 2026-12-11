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
import { bo3Game, brawlList, coachBo3Data, coachBothData, coachData, coachDeckData, deckList60, interactionProfile } from './testData';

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
  return { bytes, text, model, pages: (text.match(/\/Type \/Page\b(?!s)/g) ?? []).length };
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

  it('draws best-of-three matches grouped, light and dark, with groups running onto the next pages', async () => {
    const base = coachBo3Data();
    // Forty more matches of three lost-and-won games: groups meet each page's end.
    const more = Array.from({ length: 40 }, (_, index) => {
      const tally = { games: 3, wins: 1, losses: 2, result: 'loss' as const };
      const day = `2026-10-${String(28 - Math.floor(index / 2)).padStart(2, '0')}`;
      return [3, 2, 1].map((game) =>
        bo3Game(`x-${index}`, game, game === 2 ? 'win' : 'loss', `${day}T${10 + (index % 2) * 5}:${game}0:00`, tally, {
          note: game === 3 && index % 4 === 0 ? 'Took the long line and ran out of cards.' : '',
        }),
      );
    }).flat();
    const data = {
      ...base,
      loss_games: [...base.loss_games, ...more.filter((game) => game.game_id.endsWith('-1') || game.game_id.endsWith('-3'))],
      win_games: [...(base.win_games ?? []), ...more.filter((game) => game.game_id.endsWith('-2'))],
    };
    for (const theme of ['light', 'dark'] as const) {
      for (const results of ['losses', 'both'] as const) {
        const out = await render({ theme, include: { summary: true, losses: 'all', turnTables: false, results } }, [], data);
        expect(new TextDecoder().decode(out.bytes.slice(0, 5))).toBe('%PDF-');
        expect(out.pages).toBeGreaterThanOrEqual(results === 'both' ? 5 : 4);
        expect(out.text).not.toContain('/URI');
      }
    }
  }, 60_000);

  /** Page 1, the deck pages as the model cut them, then the one page of listed games: a page that ran over adds one. */
  const deckPagesOf = (model: ReturnType<typeof coachReportModel>) => (model.deckList?.pages.length ?? 0) + (model.combatOwnPage ? 1 : 0);
  const withDeck = { summary: true, losses: 'all' as const, turnTables: false, deckList: true, combat: true };

  it('draws a 60-card list with a sideboard and Combat & Resources, light and dark, every page whole', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const out = await render({ theme, include: withDeck }, [], coachDeckData(deckList60()));
      expect(out.model.deckList?.pages).toHaveLength(1);
      expect(out.pages).toBe(2 + deckPagesOf(out.model));
      expect(out.text).not.toContain('/URI');
    }
  }, 60_000);

  it('draws a 100-card Brawl list and the old damage count, light and dark, every page whole', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const out = await render({ theme, include: withDeck }, [], coachDeckData(brawlList(), { interaction: interactionProfile('old') }));
      expect(out.model.deckList?.columns).toBe(3);
      expect(out.pages).toBe(2 + deckPagesOf(out.model));
      expect(out.text).not.toContain('/URI');
    }
  }, 60_000);

  it('runs a long list over pages and puts Combat & Resources under a short one, every page whole', async () => {
    const long = brawlList().flatMap((card) =>
      card.deck_zone === 'deck' && card.type_category !== 'Land'
        ? [card, { ...card, display_name: `${card.display_name} Again` }, { ...card, display_name: `${card.display_name} Thrice` }]
        : [card],
    );
    const tall = await render({ theme: 'dark', include: withDeck }, [], coachDeckData(long));
    expect(tall.model.deckList!.pages.length).toBeGreaterThan(1);
    expect(tall.pages).toBe(2 + deckPagesOf(tall.model));
    const short = await render({ include: withDeck }, [], coachDeckData(deckList60().filter((card) => card.deck_zone === 'deck')));
    expect(short.model.combatOwnPage).toBe(false);
    expect(short.pages).toBe(3);
    // Every deck: Combat & Resources alone after page 1.
    const every = await render({ include: withDeck }, [], coachDeckData(deckList60(), { deck: null }));
    expect(every.pages).toBe(3);
  }, 60_000);

  it('draws the colorblind palette, light and dark, wins and losses with a turn table', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const report = buildReportModel(baseDetail(), baseShare(), { theme, palette: 'colorblind', hideOpponentName: true });
      const include = { summary: true, losses: 'all', turnTables: true, results: 'both' } as const;
      const tables = [{ heading: '22 Nov · vs Rakdos Aggro', report }];
      const standard = await render({ theme, include }, tables, coachBothData());
      const out = await render({ theme, palette: 'colorblind', include }, tables, coachBothData());
      expect(new TextDecoder().decode(out.bytes.slice(0, 5))).toBe('%PDF-');
      expect(out.model.palette).toBe('colorblind');
      expect(out.pages).toBe(standard.pages);
    }
  }, 60_000);
});
