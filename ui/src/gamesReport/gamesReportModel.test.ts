import { describe, expect, it } from 'vitest';
import {
  BREAKDOWN_ROWS,
  cutNewest,
  gamesReportFileBase,
  gamesReportModel,
  holdsMatches,
  listPageCount,
  matchResultText,
  newestFirst,
  ROWS_FIRST_PAGE,
  ROWS_PER_PAGE,
  ROWS_TITLED_PAGE,
  rowsWithResult,
  scopeLine,
  selectGames,
  winShare,
  type GameLine,
  type GamesReportModel,
  type GamesReportOptions,
  type ListLine,
  type MatchLine,
} from './gamesReportModel';
import { gameRow, gameRows, matchHistory, opponentNameOf } from './testRows';

/** The list's game lines, without the match lines over them. */
function gameLines(model: GamesReportModel): GameLine[] {
  return model.pages.flat().filter((line): line is GameLine => line.kind === 'game');
}

function matchLines(model: GamesReportModel): MatchLine[] {
  return model.pages.flat().filter((line): line is MatchLine => line.kind === 'match');
}

/** A Bo1 game: the format and best-of of one. */
const bo1 = { format_label: 'Historic Best-of-1', best_of: 1, game_number: 1 };

const options = (extra: Partial<GamesReportOptions> = {}): GamesReportOptions => ({
  theme: 'dark',
  hideNames: true,
  include: { summary: true, games: true },
  fileBase: 'games-last-30-days-2026-11-23',
  madeAt: new Date(2026, 11, 1),
  ...extra,
});

describe('games report model', () => {
  it('counts the record and win rate with draws and unfinished games left out of the rate', () => {
    const rows = [
      gameRow(1, { outcome: 'win' }),
      gameRow(2, { outcome: 'win' }),
      gameRow(3, { outcome: 'loss' }),
      gameRow(4, { outcome: 'draw' }),
      gameRow(5, { outcome: null }),
    ];
    const tiles = gamesReportModel(rows, {}, options()).summary!.tiles;
    expect(tiles.map((tile) => [tile.label, tile.value, tile.extra])).toEqual([
      ['Games', '5', '1 unfinished'],
      ['Record', '2–1', 'and 1 draw'],
      ['Win rate', '66.7%', 'of 3 decided games'],
      expect.arrayContaining(['On the play']),
      expect.arrayContaining(['On the draw']),
      expect.arrayContaining(['Game length']),
    ]);
    expect(winShare({ wins: 0, losses: 0 })).toBeNull();
  });

  it('splits play and draw and leaves unknown turn order out', () => {
    const rows = [
      gameRow(1, { went_first: 1, outcome: 'win' }),
      gameRow(2, { went_first: 1, outcome: 'loss' }),
      gameRow(3, { went_first: 0, outcome: 'win' }),
      gameRow(4, { went_first: null, outcome: 'win' }),
      gameRow(6, { went_first: undefined, outcome: 'loss' }),
    ];
    const tiles = gamesReportModel(rows, {}, options()).summary!.tiles;
    const play = tiles.find((tile) => tile.label === 'On the play')!;
    const draw = tiles.find((tile) => tile.label === 'On the draw')!;
    expect([play.value, play.extra, play.tone]).toEqual(['1–1', '50% · 2 games', 'play']);
    expect([draw.value, draw.extra, draw.tone]).toEqual(['1–0', '100% · 1 game', 'draw']);
  });

  it('averages turns and game time', () => {
    const rows = [gameRow(1, { total_turns: 8, duration_seconds: 600 }), gameRow(2, { total_turns: 11, duration_seconds: 900 }), gameRow(3, { total_turns: null, duration_seconds: null })];
    const length = gamesReportModel(rows, {}, options()).summary!.tiles.at(-1)!;
    expect(length).toEqual({ label: 'Game length', value: '9.5', extra: 'turns · 13 min a game' });
  });

  it('lists the eight most played decks and sums the rest in one line', () => {
    const rows = [
      ...Array.from({ length: 12 }, (_, index) => gameRow(index, { deck_name: 'Top Deck', deck_colors: 'R', outcome: index < 9 ? 'win' : 'loss' })),
      ...Array.from({ length: 11 }, (_, deck) =>
        Array.from({ length: 11 - deck }, (_, game) => gameRow(100 + deck * 20 + game, { deck_name: `Deck ${deck}`, outcome: game % 2 ? 'loss' : 'win' })),
      ).flat(),
    ];
    const decks = gamesReportModel(rows, {}, options()).summary!.decks;
    expect(decks.rows).toHaveLength(BREAKDOWN_ROWS);
    expect(decks.rows[0]).toMatchObject({ name: 'Top Deck', colors: 'R', games: 12, record: '9–3', rate: '75%' });
    expect(decks.rows.map((row) => row.games)).toEqual([12, 11, 10, 9, 8, 7, 6, 5]);
    // Decks 7, 8, 9 and 10: 4 + 3 + 2 + 1 games, wins on even games.
    expect(decks.rest).toBe('4 other decks · 10 games · 6–4');
  });

  it('names opponent colors by their combination, with a muted row for none seen', () => {
    const rows = [
      gameRow(1, { opp_colors: 'RB', outcome: 'win' }),
      gameRow(2, { opp_colors: 'BR', outcome: 'loss' }),
      gameRow(3, { opp_colors: 'G' }),
      gameRow(4, { opp_colors: '' }),
      gameRow(5, { opp_colors: 'C' }),
      gameRow(6, { opp_colors: 'WUBRG' }),
    ];
    const colors = gamesReportModel(rows, {}, options()).summary!.colors.rows;
    expect(colors[0]).toMatchObject({ name: 'Rakdos', colors: 'BR', games: 2, record: '1–1', rate: '50%', muted: false });
    expect(colors.map((row) => row.name)).toEqual(expect.arrayContaining(['Mono-Green', 'Colorless', '5c', 'No color seen']));
    expect(colors.find((row) => row.name === 'No color seen')).toMatchObject({ colors: '', muted: true });
  });

  it('counts draw quality in the Draw Status order, with the win rate in each', () => {
    const rows = [
      gameRow(1, { is_flood: true, is_screw: true, is_land_streak: false, outcome: 'loss' }),
      gameRow(2, { is_flood: false, is_screw: true, is_land_streak: false, outcome: 'loss' }),
      gameRow(3, { is_flood: false, is_screw: false, is_land_streak: true, outcome: 'win' }),
      gameRow(4, { is_flood: false, is_screw: false, is_land_streak: false, outcome: 'win' }),
    ];
    const cells = gamesReportModel(rows, {}, options()).summary!.drawQuality;
    expect(cells.map((cell) => [cell.label, cell.games, cell.share, cell.record, cell.rate])).toEqual([
      ['Flood', 1, '25%', '0–1', '0%'],
      ['Mana screw', 1, '25%', '0–1', '0%'],
      ['Land streak', 1, '25%', '1–0', '100%'],
      ['Normal', 1, '25%', '1–0', '100%'],
    ]);
  });

  it('words the view: deck, period, format, colours and the span of its games', () => {
    const rows = [gameRow(1, { started_at: '2026-03-03T10:00:00' }), gameRow(2, { started_at: '2026-04-01T22:00:00' })];
    expect(scopeLine(rows, { days: 30, formatLabel: 'Standard' })).toBe('2 games in view: All decks · Last 30 days · Standard · 3 Mar – 1 Apr 2026');
    expect(scopeLine(rows.slice(0, 1), { deck: 'Boros Mice', opponentColors: 'UB', days: 1 })).toBe('1 game in view: Boros Mice · Today · vs Dimir · 3 Mar 2026');
    expect(scopeLine(rows, { since: '2026-03-01', until: '2026-04-02' })).toBe('2 games in view: All decks · 1 Mar – 2 Apr 2026');
    expect(scopeLine(rows, { since: '2026-03-01' })).toBe('2 games in view: All decks · From 1 Mar 2026');
    expect(scopeLine([], { days: 7 })).toBe('No games in view. Change the filters to choose some.');
    expect(scopeLine(rows, {})).toBe('2 games in view: All decks · All time · 3 Mar – 1 Apr 2026');
    const model = gamesReportModel(rows, { days: 30, formatLabel: 'Standard' }, options());
    expect(model.subLine).toBe('All decks · Last 30 days · Standard · 3 Mar – 1 Apr 2026 · 2 games');
    // The title is about games, never "All decks"; the sub line keeps the deck filter in words.
    expect(model.heading).toBe('Your games');
    expect(model.title).toBe('Games Report – Your games');
    const deck = gamesReportModel(rows, { deck: 'Boros Mice', days: 30 }, options());
    expect([deck.heading, deck.subLine]).toEqual(['Boros Mice', 'Last 30 days · 3 Mar – 1 Apr 2026 · 2 games']);
  });

  it('lists every game newest first, whatever order the table had', () => {
    const rows = [gameRow(1, { started_at: '2026-01-01T10:00:00' }), gameRow(2, { started_at: '2026-02-01T10:00:00' }), gameRow(3, { started_at: '2026-01-15T10:00:00' })];
    expect(newestFirst(rows).map((row) => row.game_id)).toEqual(['game-2', 'game-3', 'game-1']);
    const model = gamesReportModel(rows, {}, options());
    expect(gameLines(model).map((line) => line.key)).toEqual(['game-2', 'game-3', 'game-1']);
    expect(model.summary!.form).toEqual(newestFirst(rows).reverse().map((row) => (row.outcome === 'win' ? 'W' : row.outcome === 'loss' ? 'L' : row.outcome === 'draw' ? 'D' : '?')));
  });

  it('writes each game as the page shows it, with the game number in a Best-of-3', () => {
    const [, line] = gamesReportModel(
      [
        gameRow(1, {
          outcome: 'loss',
          started_at: '2026-11-23T20:10:00',
          format_label: 'Standard Best-of-3 (Ranked)',
          best_of: 3,
          game_number: 2,
          went_first: 0,
          mulligans: 1,
          lands_seen: 17,
          land_seen_pct: 41.2,
          total_turns: 9,
          duration_seconds: 840,
          is_flood: true,
        }),
      ],
      {},
      options(),
    ).pages[0];
    expect(line).toMatchObject({
      kind: 'game',
      inMatch: true,
      lastInMatch: true,
      result: 'L',
      date: '23 Nov 2026',
      format: 'Std. BO3 (Ranked)',
      gameNumber: 'G2',
      order: 'Draw',
      mulligans: '1',
      draws: 'Flood',
      lands: '17 (42%)',
      turns: '9',
      length: '14 min',
    });
    expect(line.time).not.toBe('');
    expect((line as GameLine).when).toBe(line.time);
  });

  it("keeps opponents' names out of the whole model while hidden, and lists them when shown", () => {
    const rows = gameRows(30);
    const hidden = gamesReportModel(rows, {}, options({ hideNames: true }));
    const text = JSON.stringify(hidden);
    for (let index = 0; index < 30; index += 1) expect(text).not.toContain(opponentNameOf(index));
    expect(text).not.toContain('Zibbleworth');
    expect(hidden.pages.flat().every((line) => !('opponent' in line))).toBe(true);
    expect(matchLines(hidden).length).toBeGreaterThan(0);
    expect(hidden.footerNote).toBe("Opponents' names hidden · Game times are local time");
    const shown = gamesReportModel(rows, {}, options({ hideNames: false }));
    expect(shown.namesShown).toBe(true);
    // A long name has no space to break at: it is cut to fit its column.
    expect(shown.pages.flat().map((line) => line.opponent)).toContain(`${opponentNameOf(0).slice(0, 14)}…`);
    expect(gamesReportModel([gameRow(2, { opponent_name: 'Quillfeather' })], {}, options({ hideNames: false })).pages[0][0].opponent).toBe('Quillfeather');
    expect(shown.footerNote).toBe("Opponents' names shown · Game times are local time");
  });

  it('draws only what the font can print', () => {
    const [line] = gamesReportModel([gameRow(1, { ...bo1, deck_name: 'Dragons 🐉 Ramp', opponent_name: '山田' })], {}, options({ hideNames: false })).pages[0];
    expect(line.deck).toBe('Dragons Ramp');
    expect(line.opponent).toBe('–');
  });

  it('cuts a Bo1 list into full pages that never split a row', () => {
    const rows = gameRows(200).map((row) => ({ ...row, ...bo1 }));
    const model = gamesReportModel(rows, {}, options());
    expect(model.pages[0]).toHaveLength(ROWS_FIRST_PAGE);
    expect(model.pages.slice(1, -1).every((page) => page.length === ROWS_PER_PAGE)).toBe(true);
    expect(model.pages.flat()).toHaveLength(200);
    expect(model.pages.length).toBe(listPageCount(rows, false));
    const listOnly = gamesReportModel(rows, {}, options({ include: { summary: false, games: true } }));
    expect(listOnly.summary).toBeNull();
    expect(listOnly.listTitled).toBe(true);
    expect(listOnly.pages[0]).toHaveLength(ROWS_TITLED_PAGE);
    expect(listOnly.pages.length).toBe(listPageCount(rows, true));
    expect(gamesReportModel(rows, {}, options({ include: { summary: true, games: false } })).pages).toEqual([]);
  });

  it('copes with no rows and with one row', () => {
    const none = gamesReportModel([], {}, options());
    expect(none.summary).toBeNull();
    expect(none.pages).toEqual([]);
    expect(none.gameCount).toBe(0);
    expect(listPageCount([], false)).toBe(0);
    const one = gamesReportModel([gameRow(1, { outcome: 'win', went_first: 1 })], { deck: 'Boros Mice' }, options());
    expect(one.summary!.tiles.slice(0, 3).map((tile) => tile.value)).toEqual(['1', '1–0', '100%']);
    expect(one.summary!.decks.rest).toBeNull();
    expect(one.pages).toHaveLength(1);
    expect(one.heading).toBe('Boros Mice');
    expect(one.subLine).toMatch(/· 1 game$/);
  });

  it('names the file after the games chosen, the deck only when the page has one, and the newest game', () => {
    const rows = [gameRow(1, { started_at: '2026-03-03T10:00:00' }), gameRow(2, { started_at: '2026-04-01T22:00:00' })];
    expect(gamesReportFileBase(rows, {})).toBe('games-all-time-2026-04-01');
    expect(gamesReportFileBase(rows, { days: 30 })).toBe('games-last-30-days-2026-04-01');
    expect(gamesReportFileBase(rows, { deck: 'Boros Mice (X)', result: 'win' })).toBe('games-boros-mice-x-all-time-wins-2026-04-01');
    expect(gamesReportFileBase(rows, { cut: { newest: 25, of: 80 }, result: 'loss' })).toBe('games-newest-25-losses-2026-04-01');
    expect(gamesReportFileBase(rows, { since: '2026-03-01', until: '2026-04-02', result: 'loss' })).toBe('games-2026-03-01-to-2026-04-02-losses');
    expect(gamesReportFileBase([], {})).toBe('games-all-time');
  });

  it('never puts an opponent in the file name', () => {
    const rows = gameRows(40);
    for (const scope of [{}, { days: 30 }, { cut: { newest: 10, of: 40 }, result: 'loss' as const }]) {
      expect(gamesReportFileBase(rows, scope)).not.toMatch(/zibbleworth/i);
    }
  });

  it('keeps the newest N games, and names the cut only when it leaves games out', () => {
    const rows = gameRows(108);
    const { rows: held, cut } = cutNewest(rows, 50);
    expect(held).toHaveLength(50);
    expect(cut).toEqual({ newest: 50, of: 108 });
    expect(held.map((row) => row.game_id)).toEqual(newestFirst(rows).slice(0, 50).map((row) => row.game_id));
    expect(cutNewest(rows, null)).toEqual({ rows });
    expect(cutNewest(rows.slice(0, 20), 50)).toEqual({ rows: rows.slice(0, 20) });
  });

  it('filters by result before the newest N, so Newest 25 with Losses is the last 25 losses', () => {
    const rows = gameRows(200);
    const losses = rows.filter((row) => row.outcome === 'loss');
    expect(rowsWithResult(rows, 'both')).toBe(rows);
    expect(rowsWithResult(rows, 'win').every((row) => row.outcome === 'win')).toBe(true);
    // Draws and unfinished games are neither wins nor losses.
    expect(rowsWithResult(rows, 'win').length + losses.length).toBeLessThan(rows.length);
    const { rows: held, cut } = selectGames(rows, 'loss', 25);
    expect(held).toHaveLength(25);
    expect(held.every((row) => row.outcome === 'loss')).toBe(true);
    expect(held.map((row) => row.game_id)).toEqual(newestFirst(losses).slice(0, 25).map((row) => row.game_id));
    expect(cut).toEqual({ newest: 25, of: losses.length });
    expect(selectGames(rows, 'win', null).cut).toBeUndefined();
    expect(selectGames(rows.slice(0, 9), 'loss', 25)).toEqual({ rows: rows.slice(0, 9).filter((row) => row.outcome === 'loss') });
  });

  it('words the newest N and the result in the dialog line, the PDF sub line, page 1 and the list heading', () => {
    const rows = [gameRow(1, { ...bo1, started_at: '2026-10-12T10:00:00', outcome: 'loss' }), gameRow(2, { started_at: '2026-12-01T22:00:00', outcome: 'loss' })];
    const scope = { formatLabel: 'Standard', result: 'loss' as const, cut: { newest: 25, of: 108 } };
    expect(scopeLine(rows, scope, false)).toBe('2 games: All decks · Newest 25 losses · Standard · 12 Oct – 1 Dec 2026');
    expect(scopeLine(rows, { cut: { newest: 25, of: 60 } }, false)).toBe('2 games: All decks · Newest 25 games · 12 Oct – 1 Dec 2026');
    expect(scopeLine(rows, { days: 30, result: 'win' }, false)).toBe('2 games: All decks · Last 30 days · wins only · 12 Oct – 1 Dec 2026');
    expect(scopeLine(rows, { result: 'loss' }, false)).toBe('2 games: All decks · All time · losses only · 12 Oct – 1 Dec 2026');
    expect(scopeLine(rows, { since: '2026-10-01', until: '2026-12-02', result: 'loss' }, false)).toBe('2 games: All decks · 1 Oct – 2 Dec 2026 · losses only');
    expect(scopeLine(rows, { days: 30 }, true)).toBe('2 games in view: All decks · Last 30 days · 12 Oct – 1 Dec 2026');
    const model = gamesReportModel(rows, scope, options());
    expect(model.heading).toBe('Your losses');
    expect(model.subLine).toBe('All decks · Newest 25 losses · Standard · 12 Oct – 1 Dec 2026 · 2 losses');
    expect(model.cutNote).toBe('Every figure on this page is over your newest 25 losses, not all 108.');
    expect(model.listHeading).toBe('Newest 25 losses');
    expect(model.listRight).toBe('25 of 108 losses · newest first');
    expect(model.followLine).toBe('Your newest 25 losses follow, newest first.');
    const wins = gamesReportModel(rows, { days: 30, result: 'win' }, options());
    expect([wins.heading, wins.cutNote, wins.listHeading, wins.listRight, wins.followLine]).toEqual([
      'Your wins',
      null,
      'Every win',
      '2 wins · newest first',
      'Every win follows, newest first: 2 rows.',
    ]);
    const whole = gamesReportModel(rows, { days: 30 }, options());
    expect([whole.cutNote, whole.listHeading, whole.listRight, whole.followLine]).toEqual([
      null,
      'Every game',
      '2 games · newest first',
      'Every game follows, newest first: 2 rows.',
    ]);
  });

  it('leaves the record, win rate and form out of a losses-only summary, and shows shares instead', () => {
    const normal = { is_flood: false, is_screw: false, is_land_streak: false };
    const rows = [
      gameRow(1, { ...normal, outcome: 'loss', went_first: 1, mulligans: 1, deck_name: 'Boros Mice', is_flood: true }),
      gameRow(2, { ...normal, outcome: 'loss', went_first: 0, mulligans: 0, deck_name: 'Boros Mice' }),
      gameRow(3, { ...normal, outcome: 'loss', went_first: 0, mulligans: 0, deck_name: 'Simic Ramp' }),
      gameRow(4, { ...normal, outcome: 'loss', went_first: null, mulligans: null, deck_name: 'Boros Mice' }),
    ];
    const model = gamesReportModel(rows, { result: 'loss' }, options());
    const summary = model.summary!;
    expect(summary.side).toBe('loss');
    expect(summary.form).toEqual([]);
    expect(summary.tiles.map((tile) => [tile.label, tile.value, tile.extra])).toEqual([
      ['Games', '4', 'Losses only'],
      ['On the play', '1', '33% of 3 losses'],
      ['On the draw', '2', '67% of 3 losses'],
      ['Mulliganed', '1', '33% of 3 losses'],
      expect.arrayContaining(['Game length']),
    ]);
    expect(summary.tiles.map((tile) => tile.label)).not.toContain('Win rate');
    expect(summary.tiles.map((tile) => tile.label)).not.toContain('Record');
    expect(summary.decks.rows[0]).toMatchObject({ name: 'Boros Mice', games: 3, record: '', rate: '75%', winShare: null, share: 0.75 });
    expect(summary.drawQuality[0]).toMatchObject({ label: 'Flood', games: 1, record: '', rate: '', winShare: null, detail: '25% of losses', portion: 0.25 });
    expect(summary.note).toBe('Losses only, so there is no record or win rate: each share is of the 4 losses in this report.');
    // Nothing anywhere reads as a win rate.
    expect(JSON.stringify(summary)).not.toMatch(/won|–0|0–/);
  });

  it('words a wins-only summary as wins, and sums the rest by share', () => {
    const rows = [
      ...Array.from({ length: 12 }, (_, index) => gameRow(index, { deck_name: 'Top Deck', outcome: 'win' })),
      ...Array.from({ length: 10 }, (_, deck) => gameRow(100 + deck, { deck_name: `Deck ${deck}`, outcome: 'win' })),
    ];
    const summary = gamesReportModel(rows, { days: 30, result: 'win' }, options()).summary!;
    expect(summary.tiles[0]).toMatchObject({ label: 'Games', value: '22', extra: 'Wins only' });
    expect(summary.decks.rows).toHaveLength(BREAKDOWN_ROWS);
    expect(summary.decks.rest).toBe('3 other decks · 3 wins · 14%');
    expect(summary.drawQuality.every((cell) => cell.detail.endsWith('of wins'))).toBe(true);
  });

  it("keeps opponents' names out of a one-sided, newest-N model while hidden", () => {
    const rows = selectGames(gameRows(80), 'loss', 10);
    const text = JSON.stringify(gamesReportModel(rows.rows, { result: 'loss', cut: rows.cut }, options({ hideNames: true })));
    expect(text).not.toContain('Zibbleworth');
  });

  it('says a period has no games once the line is not the table', () => {
    expect(scopeLine([], { days: 7, deck: 'Boros Mice', opponentColors: 'UB' }, false)).toBe('No games: Boros Mice · Last 7 days · vs Dimir.');
    expect(scopeLine([], { days: 7 }, true)).toBe('No games in view. Change the filters to choose some.');
  });

  describe('Best-of-3 matches', () => {
    const bo3 = { format_label: 'Standard Best-of-3 (Ranked)', best_of: 3 };
    function match(id: string, results: Array<string | null>, times: string[], extra: Record<string, unknown> = {}) {
      const wins = results.filter((result) => result === 'win').length;
      const losses = results.filter((result) => result === 'loss').length;
      return results.map((outcome, index) =>
        gameRow(index + 1, {
          ...bo3,
          game_id: `${id}-g${index + 1}`,
          match_id: id,
          game_number: index + 1,
          outcome,
          match_wins: wins,
          match_losses: losses,
          started_at: times[index],
          deck_name: 'Boros Mice',
          deck_colors: 'RW',
          opponent_name: 'Quillfeather',
          ...extra,
        }),
      );
    }

    it('puts a match under one line, where its newest game is, its games in playing order', () => {
      const rows = [
        gameRow(2, { ...bo1, game_id: 'solo-late', started_at: '2026-11-20T11:30:00' }),
        // Shuffled on purpose: the table's sort is not the report's.
        ...match('m-a', ['loss', 'win', 'win'], ['2026-11-20T10:00:00', '2026-11-20T10:25:00', '2026-11-20T10:50:00']).reverse(),
        gameRow(2, { ...bo1, game_id: 'solo-mid', started_at: '2026-11-20T10:30:00' }),
        ...match('m-b', ['loss', 'loss'], ['2026-11-20T09:00:00', '2026-11-20T09:25:00']),
      ];
      const model = gamesReportModel(rows, {}, options());
      expect(model.pages.flat().map((line) => line.key)).toEqual([
        'solo-late',
        'match-m-a',
        'm-a-g1',
        'm-a-g2',
        'm-a-g3',
        'solo-mid',
        'match-m-b',
        'm-b-g1',
        'm-b-g2',
      ]);
      const [head, ...games] = model.pages.flat().slice(1, 5) as [MatchLine, ...GameLine[]];
      expect(head).toMatchObject({
        kind: 'match',
        result: 'W',
        date: '20 Nov 2026',
        deck: 'Boros Mice',
        deckColors: 'WR',
        format: 'Std. BO3 (Ranked)',
        outcome: 'Won 2–1',
        shown: null,
      });
      expect(games.map((line) => [line.gameNumber, line.inMatch, line.lastInMatch, line.result])).toEqual([
        ['G1', true, false, 'L'],
        ['G2', true, false, 'W'],
        ['G3', true, true, 'W'],
      ]);
      // A group shares one shade; the next block takes the other.
      const shades = model.pages.flat().map((line) => line.shade);
      expect(shades).toEqual([false, true, true, true, true, false, true, true, true]);
      // A Bo1 game stays one row, as before.
      expect(model.pages.flat()[0]).toMatchObject({ kind: 'game', inMatch: false, lastInMatch: false, when: '' });
      expect(holdsMatches(rows)).toBe(true);
      expect(holdsMatches(rows.filter((row) => row.best_of === 1))).toBe(false);
    });

    it("words the match's result by the one rule, its score over the whole match", () => {
      const base = { ...bo3, match_id: 'm' };
      expect(matchResultText(gameRow(1, { ...base, match_wins: 2, match_losses: 1 }))).toBe('Won 2–1');
      expect(matchResultText(gameRow(1, { ...base, match_wins: 0, match_losses: 2 }))).toBe('Lost 0–2');
      expect(matchResultText(gameRow(1, { ...base, match_wins: 2, match_losses: 1, match_result: 'win' }))).toBe('Won 2–1');
      // Won game 1, then quit at the sideboard screen: Arena's result says lost.
      expect(matchResultText(gameRow(1, { ...base, match_wins: 1, match_losses: 0, match_result: 'loss' }))).toBe('Lost · game score 1–0, ended early');
      expect(matchResultText(gameRow(1, { ...base, match_wins: 1, match_losses: 1, match_result: null }))).toBe('Game score 1–1');
      const [ended] = matchLines(gamesReportModel(match('m-e', ['win'], ['2026-11-20T10:00:00'], { match_result: 'loss' }), {}, options()));
      expect([ended.result, ended.outcome, ended.shown]).toEqual(['L', 'Lost · game score 1–0, ended early', null]);
      const [open] = matchLines(gamesReportModel(match('m-o', ['win', 'loss'], ['2026-11-20T10:00:00', '2026-11-20T10:25:00'], { match_result: null }), {}, options()));
      expect([open.result, open.outcome]).toEqual(['?', 'Game score 1–1']);
    });

    it('groups the games of a match the filters kept, and says how many of its games are shown', () => {
      const rows = match('m-a', ['win', 'loss', 'win'], ['2026-11-20T10:00:00', '2026-11-20T10:25:00', '2026-11-20T10:50:00']);
      const losses = gamesReportModel(selectGames(rows, 'loss', null).rows, { result: 'loss' }, options());
      const [head, game] = losses.pages[0] as [MatchLine, GameLine];
      expect([head.result, head.outcome, head.shown, head.date]).toEqual(['W', 'Won 2–1', '1 of 3 games shown', '20 Nov 2026']);
      expect([game.gameNumber, game.result]).toEqual(['G2', 'L']);
      // The report still counts games.
      expect(losses.listRight).toBe('1 loss · newest first');
      const newest = selectGames(rows, 'both', 2);
      const [cut] = matchLines(gamesReportModel(newest.rows, { cut: newest.cut }, options()));
      expect(cut.shown).toBe('2 of 3 games shown');
      expect(gameLines(gamesReportModel(newest.rows, { cut: newest.cut }, options())).map((line) => line.gameNumber)).toEqual(['G2', 'G3']);
    });

    it("puts the match's common facts on its line, the opponent only when names are shown", () => {
      const rows = match('m-a', ['win', 'win'], ['2026-11-20T23:40:00', '2026-11-21T00:05:00'], { opp_colors: 'U' });
      rows[1].opp_colors = 'B';
      const hidden = gamesReportModel(rows, {}, options());
      const [head, first, second] = hidden.pages[0] as [MatchLine, GameLine, GameLine];
      expect(head.oppColors).toBe('UB');
      expect('opponent' in head).toBe(false);
      expect(JSON.stringify(hidden)).not.toContain('Quillfeather');
      // A game on another day than its match line says the day.
      expect(first.when).toBe(first.time);
      expect(second.when).toBe('21 Nov');
      const shown = gamesReportModel(rows, {}, options({ hideNames: false }));
      expect((shown.pages[0][0] as MatchLine).opponent).toBe('Quillfeather');
    });

    it("keeps a match's line and games on one page, and counts the pages the dialog says", () => {
      // 46 Bo1 games leave two rows on page 1: the 3-game match after them moves whole to page 2.
      const solos = Array.from({ length: 46 }, (_, index) =>
        gameRow(index, { ...bo1, game_id: `solo-${index}`, match_id: `solo-${index}`, started_at: `2026-11-${String(28 - Math.floor(index / 10)).padStart(2, '0')}T${String(10 + (index % 10)).padStart(2, '0')}:00:00` }),
      );
      const rows = [...solos, ...match('m-z', ['win', 'loss', 'win'], ['2026-11-01T10:00:00', '2026-11-01T10:25:00', '2026-11-01T10:50:00'])];
      const model = gamesReportModel(rows, {}, options());
      expect(model.pages).toHaveLength(2);
      expect(model.pages[0]).toHaveLength(46);
      expect(model.pages[1].map((line) => line.kind)).toEqual(['match', 'game', 'game', 'game']);
      expect(listPageCount(rows, false)).toBe(2);
      // Two more Bo1 games fill page 1 exactly; the match still starts page 2.
      const full = [...rows, gameRow(1, { ...bo1, game_id: 'x1', started_at: '2026-11-29T10:00:00' }), gameRow(1, { ...bo1, game_id: 'x2', started_at: '2026-11-29T11:00:00' })];
      expect(gamesReportModel(full, {}, options()).pages.map((page) => page.length)).toEqual([ROWS_FIRST_PAGE, 4]);
      for (const count of [10, 47, 48, 49, 95, 160, 333]) {
        const history = matchHistory(count);
        for (const titled of [false, true]) {
          const out = gamesReportModel(history, {}, options({ include: { summary: !titled, games: true } }));
          expect(out.pages.length).toBe(listPageCount(history, titled));
          expect(out.pages.flat().filter((line) => line.kind === 'game')).toHaveLength(history.length);
          out.pages.forEach((page, index) => {
            const room = index ? ROWS_PER_PAGE : titled ? ROWS_TITLED_PAGE : ROWS_FIRST_PAGE;
            expect(page.length).toBeLessThanOrEqual(room);
            // Never a match line at a page's foot, never a page that starts inside a match.
            expect(page.at(-1)!.kind).toBe('game');
            const top: ListLine = page[0];
            expect(top.kind === 'match' || !top.inMatch).toBe(true);
          });
        }
      }
    });

    it("counts Best-of-3 matches once on page 1, only those whose every game is in the report", () => {
      const history = matchHistory(162);
      const summary = gamesReportModel(history, { days: 90 }, options()).summary!;
      expect(summary.matches).toEqual({ text: 'Best-of-3 matches: 30–18 in 54', detail: '63% won · 6 not decided' });
      // Every other figure stays per game.
      expect(summary.tiles[0]).toMatchObject({ label: 'Games', value: '162' });
      const newest = selectGames(history, 'both', 25);
      const cut = gamesReportModel(newest.rows, { cut: newest.cut }, options()).summary!;
      expect(cut.matches).toEqual({
        text: 'Best-of-3 matches: 4–3 in 8',
        detail: '57% won · 1 not decided · 1 match left out: not every game of it is in this report',
      });
      const part = selectGames(match('m-a', ['win', 'loss', 'win'], ['2026-11-20T10:00:00', '2026-11-20T10:25:00', '2026-11-20T10:50:00']), 'both', 1);
      expect(gamesReportModel(part.rows, { cut: part.cut }, options()).summary!.matches).toEqual({
        text: 'Best-of-3 matches: no whole match in this report',
        detail: '1 match only in part',
      });
      expect(gamesReportModel(selectGames(history, 'win', null).rows, { result: 'win' }, options()).summary!.matches).toBeNull();
      expect(gamesReportModel(selectGames(history, 'loss', null).rows, { result: 'loss' }, options()).summary!.matches).toBeNull();
      expect(gamesReportModel(history.filter((row) => row.best_of === 1), {}, options()).summary!.matches).toBeNull();
    });

    it('says the list holds matches together, and keeps names out of every match line while hidden', () => {
      const history = matchHistory(60);
      const model = gamesReportModel(history, { days: 30 }, options());
      expect(model.followLine).toBe(`Every game follows, newest first, a Best-of-3 match together: ${history.length} games.`);
      const newest = selectGames(history, 'loss', 10);
      expect(gamesReportModel(newest.rows, { result: 'loss', cut: newest.cut }, options()).followLine).toBe(
        'Your newest 10 losses follow, newest first, a Best-of-3 match together.',
      );
      const text = JSON.stringify(model);
      expect(text).not.toContain('Zibbleworth');
      expect(matchLines(model).every((line) => !('opponent' in line))).toBe(true);
      expect(matchLines(gamesReportModel(history, {}, options({ hideNames: false }))).every((line) => line.opponent?.startsWith('Zibbleworth'))).toBe(true);
    });
  });
});

describe('games report colors', () => {
  it('carries the palette: standard when left out, colorblind when asked', () => {
    const rows = gameRows(4);
    expect(gamesReportModel(rows, {}, options()).palette).toBe('standard');
    expect(gamesReportModel(rows, {}, options({ palette: 'colorblind' })).palette).toBe('colorblind');
  });
});
