import { describe, expect, it } from 'vitest';
import { gamesReportModel } from './gamesReportModel';
import {
  answersText,
  detailLimitText,
  detailOffered,
  gamePagesOrder,
  SELECTED_DETAIL_MAX,
  selectedFileBase,
  selectedLine,
  selectedScope,
} from './selectedGames';
import { gameRow, gameRows } from './testRows';

const options = { theme: 'light' as const, hideNames: true, include: { summary: true, games: true }, fileBase: 'x', madeAt: new Date(2026, 11, 1) };

/** Four picked games: a Bo3 match's two games with a Bo1 game between them, and a newer Bo1 game. */
function picked() {
  const bo3 = { match_id: 'm1', best_of: 3, format_label: 'Standard Best-of-3 (Ranked)', deck_name: 'Boros Mice', match_wins: 1, match_losses: 1 };
  return [
    gameRow(1, { ...bo3, game_id: 'm1-g2', game_number: 2, started_at: '2026-12-01T11:00:00', outcome: 'loss' }),
    gameRow(2, { game_id: 'solo-old', match_id: 's1', best_of: 1, game_number: 1, format_label: 'Historic Best-of-1', deck_name: 'Boros Mice', started_at: '2026-10-12T10:30:00', outcome: 'loss' }),
    gameRow(3, { game_id: 'solo-new', match_id: 's2', best_of: 1, game_number: 1, format_label: 'Historic Best-of-1', deck_name: 'Boros Mice', started_at: '2026-12-01T12:00:00', outcome: 'win' }),
    gameRow(4, { ...bo3, game_id: 'm1-g1', game_number: 1, started_at: '2026-12-01T10:00:00', outcome: 'loss' }),
  ];
}

describe('selected games report', () => {
  it('says how many games were picked, their results and their days', () => {
    expect(selectedLine(picked())).toBe('4 selected games: 3 losses, 1 win · 12 Oct – 1 Dec 2026');
    expect(selectedLine([gameRow(1, { outcome: 'loss', started_at: '2026-12-01T10:00:00' })])).toBe('1 selected game: a loss · 1 Dec 2026');
    expect(selectedLine([gameRow(1, { outcome: null, started_at: '2026-12-01T10:00:00' })])).toBe('1 selected game: unfinished · 1 Dec 2026');
    // The same day once; draws and unfinished games as the report words them.
    const day = [
      gameRow(1, { outcome: 'win', started_at: '2026-12-01T10:00:00' }),
      gameRow(2, { outcome: 'win', started_at: '2026-12-01T11:00:00' }),
      gameRow(3, { outcome: 'draw', started_at: '2026-12-01T12:00:00' }),
      gameRow(4, { outcome: null, started_at: '2026-12-01T13:00:00' }),
    ];
    expect(selectedLine(day)).toBe('4 selected games: 2 wins, 1 draw, 1 unfinished · 1 Dec 2026');
  });

  it('heads the PDF with the picked count in place of a period, and changes nothing without it', () => {
    const rows = picked();
    const model = gamesReportModel(rows, selectedScope(rows), options);
    expect(model.heading).toBe('Boros Mice');
    expect(model.subLine).toBe('4 selected games · 12 Oct – 1 Dec 2026');
    const mixed = [...rows, gameRow(9, { deck_name: 'Dimir Midrange', started_at: '2026-11-01T10:00:00' })];
    expect(selectedScope(mixed)).toEqual({ picked: 5 });
    const one = gamesReportModel(mixed.slice(0, 1), { picked: 1 }, options);
    expect(one.heading).toBe('Selected games');
    expect(one.subLine).toBe('1 selected game · 1 Dec 2026');
    // The ordinary report reads as it did.
    expect(gamesReportModel(rows, { days: 30 }, options).subLine).toBe('All decks · Last 30 days · 12 Oct – 1 Dec 2026 · 4 games');
  });

  it('names the file by how many were picked, the deck only when every game used it', () => {
    expect(selectedFileBase(picked())).toBe('games-boros-mice-selected-4-2026-12-01');
    const mixed = [...picked(), gameRow(9, { deck_name: 'Dimir Midrange', started_at: '2026-11-01T10:00:00' })];
    expect(selectedFileBase(mixed)).toBe('games-selected-5-2026-12-01');
  });

  it('puts each game\'s pages in the game list\'s own order, a Best-of-3 match together in game order', () => {
    const rows = picked();
    const order = gamePagesOrder(rows).map((row) => row.game_id);
    expect(order).toEqual(['solo-new', 'm1-g1', 'm1-g2', 'solo-old']);
    const listed = gamesReportModel(rows, selectedScope(rows), options)
      .pages.flat()
      .filter((line) => line.kind === 'game')
      .map((line) => line.key);
    expect(order).toEqual(listed);
    // A long history with many matches: still the list's order, every game once.
    const many = gameRows(60);
    const manyListed = gamesReportModel(many, { picked: 60 }, options)
      .pages.flat()
      .filter((line) => line.kind === 'game')
      .map((line) => line.key);
    expect(gamePagesOrder(many).map((row) => row.game_id)).toEqual(manyListed);
  });

  it('offers each game\'s own pages for up to 25 games', () => {
    expect(SELECTED_DETAIL_MAX).toBe(25);
    expect(detailOffered(1)).toBe(true);
    expect(detailOffered(25)).toBe(true);
    expect(detailOffered(26)).toBe(false);
    expect(detailOffered(0)).toBe(false);
    expect(detailLimitText(31)).toBe('Offered for up to 25 games; 31 are selected.');
  });

  it('words the saved answers for one, both, all or some games', () => {
    expect(answersText(1, 1)).toBe('Saved for this game, after its first page');
    expect(answersText(2, 2)).toBe("Saved for both games, each after its game's first page");
    expect(answersText(4, 4)).toBe("Saved for all 4 games, each after its game's first page");
    expect(answersText(2, 4)).toBe("Saved for 2 of the 4 games, each after its game's first page");
  });
});
