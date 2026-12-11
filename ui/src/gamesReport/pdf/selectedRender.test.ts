// @vitest-environment node
/**
 * Builds real selected-games report PDFs from invented games (images left as
 * placeholders, fonts from the files on disk): the summary and list over the
 * picked rows, then each game's own pages in the list's order. The page count
 * must be what the parts add up to.
 */
import { pdf } from '@react-pdf/renderer';
import { describe, expect, it } from 'vitest';
import type { AllGamesRow } from '../../api';
import type { FontSources } from '../../share/pdf/fonts';
import { registerReportFonts } from '../../share/pdf/fonts';
import { documentOf } from '../../share/pdf/render';
import { buildReportModel } from '../../share/pdf/model';
import { baseDetail, baseShare, bo3Match, savedReview } from '../../share/pdf/testGames';
import { listPageCount } from '../gamesReportModel';
import { selectedScope, type SelectedGamesReportOptions } from '../selectedGames';
import { gameRow } from '../testRows';
import { buildSelectedReportModel, type SelectedGameRead } from './selectedModel';
import { selectedDocumentOf } from './selectedRender';

const file = (name: string) => decodeURIComponent(new URL(`../../share/pdf/fonts/${name}`, import.meta.url).pathname);
const FONTS: FontSources = {
  inter: { 400: file('inter-400.woff'), 600: file('inter-600.woff'), 700: file('inter-700.woff'), 800: file('inter-800.woff') },
  mana: file('mana-cost.woff'),
};

const PAGE = /\/Type \/Page\b(?!s)/g;

/** Three picked games: two games of a Bo3 match and a newer Bo1 game, each with its payloads. */
function picked(): { rows: AllGamesRow[]; reads: Map<string, SelectedGameRead | null> } {
  const match = bo3Match(['win', 'loss', 'win']);
  const solo = { detail: baseDetail(), share: baseShare() };
  solo.detail.game = { ...solo.detail.game, game_id: 'game-solo', started_at: '2026-08-13T20:00:00' };
  solo.share = { ...solo.share, game_id: 'game-solo' };
  const rows = [
    gameRow(1, { game_id: 'game-solo', match_id: 'solo', best_of: 1, game_number: 1, format_label: 'Standard Best-of-1', deck_name: 'Izzet Spells', started_at: '2026-08-13T20:00:00', outcome: 'win' }),
    ...[0, 1].map((index) =>
      gameRow(2 + index, {
        game_id: match.rows[index].game_id,
        match_id: 'match-bo3',
        best_of: 3,
        game_number: index + 1,
        format_label: 'Standard Best-of-3 (Ranked)',
        deck_name: 'Izzet Spells',
        started_at: match.rows[index].started_at ?? '',
        outcome: match.rows[index].outcome,
        match_wins: 2,
        match_losses: 1,
      }),
    ),
  ];
  const reads = new Map<string, SelectedGameRead | null>([
    ['game-solo', solo],
    ['game-1', match.games[0]],
    ['game-2', match.games[1]],
  ]);
  return { rows, reads };
}

function optionsOf(changes: Partial<SelectedGamesReportOptions> = {}, include: Partial<SelectedGamesReportOptions['include']> = {}): SelectedGamesReportOptions {
  return {
    theme: 'light',
    hideNames: true,
    fileBase: 'games-selected-3-2026-08-13',
    madeAt: new Date(2026, 11, 1),
    ...changes,
    include: { summary: true, games: true, gamePages: true, turns: true, ...include },
  };
}

async function pagesOf(element: Parameters<typeof pdf>[0]): Promise<{ pages: number; bytes: Uint8Array }> {
  registerReportFonts(FONTS);
  const blob = await pdf(element).toBlob();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { bytes, pages: (new TextDecoder('latin1').decode(bytes).match(PAGE) ?? []).length };
}

async function render(options: SelectedGamesReportOptions, reads?: Map<string, SelectedGameRead | null>) {
  const game = picked();
  const model = buildSelectedReportModel(game.rows, selectedScope(game.rows), options, reads ?? game.reads);
  const out = await pagesOf(selectedDocumentOf(model, { cards: {}, art: {} }));
  return { ...out, model, rows: game.rows };
}

/** One game's own report, as Share → PDF makes it: the pages it adds here when Turn by turn is ticked. */
async function ownReportPages(read: SelectedGameRead, options: SelectedGamesReportOptions, review = options.reviews?.[read.detail.game.game_id] ?? null) {
  const model = buildReportModel(read.detail, read.share, { theme: options.theme, palette: options.palette, hideOpponentName: options.hideNames, review });
  return (await pagesOf(documentOf(model, { cards: {}, art: {} }))).pages;
}

describe('selected games report PDF', () => {
  it('draws the summary, the list and every game\'s own pages in the list\'s order, light and dark', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const options = optionsOf({ theme, reviews: { 'game-2': savedReview({ game_id: 'game-2' }) } });
      const out = await render(options);
      expect(new TextDecoder().decode(out.bytes.slice(0, 5))).toBe('%PDF-');
      // The list's order: the newer Bo1 game, then the match's games in game order.
      expect(out.model.games.map((game) => [game.gameId, game.number, game.of])).toEqual([
        ['game-solo', 1, 3],
        ['game-1', 2, 3],
        ['game-2', 3, 3],
      ]);
      expect(out.model.games[2].report.review).not.toBeNull();
      expect(out.model.list.followLine).toMatch(/Then each game's own pages, in the same order\.$/);
      let own = 0;
      for (const [, read] of picked().reads) own += await ownReportPages(read!, options);
      // Each game as its own report: page 1 and turn by turn, game 3 with its AI Coach page too.
      expect(own).toBe(2 + 2 + 3);
      expect(out.pages).toBe(1 + listPageCount(out.rows, false) + own);
    }
  }, 90_000);

  it('makes the summary and list alone, and the game pages without turn by turn', async () => {
    const none = await render(optionsOf({}, { gamePages: false }));
    expect(none.model.games).toEqual([]);
    expect(none.pages).toBe(1 + listPageCount(none.rows, false));
    const options = optionsOf({}, { turns: false });
    const noTurns = await render(options);
    expect(noTurns.model.games.every((game) => !game.turns)).toBe(true);
    // Each game's page 1 alone, the ending on it (a long one runs on to a second page): what each adds by itself.
    const game = picked();
    let alone = 0;
    for (const row of game.rows) {
      const one = buildSelectedReportModel([row], { picked: 1 }, { ...options, include: { ...options.include, summary: false, games: false } }, game.reads);
      expect(one.games).toHaveLength(1);
      alone += (await pagesOf(selectedDocumentOf(one, { cards: {}, art: {} }))).pages;
    }
    expect(alone).toBeGreaterThanOrEqual(3);
    expect(noTurns.pages).toBe(1 + listPageCount(noTurns.rows, false) + alone);
    // Each game's pages alone, nothing before them.
    const pagesOnly = await render(optionsOf({}, { summary: false, games: false }));
    expect(pagesOnly.pages).toBe(2 + 2 + 2);
  }, 90_000);

  it('gives a game that could not be read no pages, and keeps its row in the list', async () => {
    const reads = picked().reads;
    reads.set('game-1', null);
    const out = await render(optionsOf({ theme: 'dark' }), reads);
    expect(out.model.games.map((game) => game.gameId)).toEqual(['game-solo', 'game-2']);
    expect(out.model.missing).toEqual([2]);
    expect(out.model.list.gameCount).toBe(3);
    expect(out.model.list.followLine).toContain('Game 2 of 3 in the list could not be read, so it has no pages here.');
    expect(out.pages).toBe(1 + listPageCount(out.rows, false) + 2 + 2);
  }, 60_000);

  it('draws the colorblind palette with the same pages', async () => {
    for (const theme of ['light', 'dark'] as const) {
      const standard = await render(optionsOf({ theme }));
      const colorblind = await render(optionsOf({ theme, palette: 'colorblind' }));
      expect(colorblind.model.list.palette).toBe('colorblind');
      expect(colorblind.model.games.every((game) => game.report.palette === 'colorblind')).toBe(true);
      expect(colorblind.pages).toBe(standard.pages);
    }
  }, 90_000);

  it('reads no game\'s pages past the limit', async () => {
    const rows = Array.from({ length: 26 }, (_, index) => gameRow(index, { game_id: `g${index}` }));
    const model = buildSelectedReportModel(rows, selectedScope(rows), optionsOf(), new Map());
    expect(model.games).toEqual([]);
    expect(model.missing).toEqual([]);
  });
});
