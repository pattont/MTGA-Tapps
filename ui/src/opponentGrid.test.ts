import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MatchupNotFoundError,
  fetchMatchupDetail,
  type MatchupDeckInfo,
  type MatchupRow,
  type OpponentColorDeckRow,
  type OpponentColorRow,
} from './api';
import {
  GRID_FULL_TINT_GAMES,
  DECK_HIGHLIGHT_MIN_GAMES,
  HIGHLIGHT_MIN_GAMES,
  MAX_DECK_COLUMNS,
  NOT_NAMED,
  GROUPING_STORAGE_KEY,
  SOURCE_LABELS,
  buildColorGrid,
  buildDeckGrid,
  cellRate,
  cellTint,
  hasGroups,
  matchesSearch,
  matchupHighlights,
  readGrouping,
  rowsAgainst,
  sortGridRows,
  storeGrouping,
  type GridCell,
  type GridRow,
  type OpponentGridModel,
} from './opponentGrid';

function row(overrides: Partial<MatchupRow>): MatchupRow {
  return {
    deck_name: 'Boros Mouse',
    opponent_deck: 'Lifegain',
    games: 0,
    wins: 0,
    losses: 0,
    win_rate: null,
    g1_wins: 0,
    g1_losses: 0,
    later_wins: 0,
    later_losses: 0,
    ...overrides,
  };
}

function gridRow(overrides: Partial<GridRow> & { label: string }): GridRow {
  const total = overrides.total ?? { games: 0, wins: 0, losses: 0 };
  return {
    key: overrides.label,
    names: [overrides.label],
    colors: '',
    source: null,
    opensFocus: true,
    notNamed: false,
    games: total.games,
    total,
    cells: {},
    ...overrides,
  };
}

function cell(wins: number, losses: number, games = wins + losses): GridCell {
  return { games, wins, losses };
}

function labels(rows: GridRow[]): string[] {
  return rows.map((item) => item.label);
}

describe('constants', () => {
  it('match the design', () => {
    expect(GRID_FULL_TINT_GAMES).toBe(5);
    expect(MAX_DECK_COLUMNS).toBe(7);
    expect(HIGHLIGHT_MIN_GAMES).toBe(8);
    expect(NOT_NAMED).toBe('Not named');
    expect(SOURCE_LABELS).toEqual({
      list: 'Meta list',
      rule: 'Archetype',
      role: 'Deck type',
      makeup: 'Deck type',
      ai: 'Deck AI',
      user: 'Yours',
      renamed: 'Renamed',
    });
  });
});

describe('buildDeckGrid', () => {
  const rows = [
    row({ deck_name: 'Boros Mouse', opponent_deck: 'Lifegain', games: 4, wins: 3, losses: 1 }),
    row({ deck_name: 'Dimir Tempo', opponent_deck: 'Lifegain', games: 2, wins: 0, losses: 2 }),
    row({ deck_name: 'Dimir Tempo', opponent_deck: 'Azorius Control', games: 5, wins: 2, losses: 3 }),
    row({ deck_name: 'Azorius Ward', opponent_deck: 'Azorius Control', games: 1, wins: 1, losses: 0 }),
    row({ deck_name: 'Boros Mouse', opponent_deck: null, games: 3, wins: 1, losses: 1 }),
  ];
  const info: MatchupDeckInfo[] = [
    { opponent_deck: 'Lifegain', colors: 'W', source: 'rule' },
    { opponent_deck: 'Azorius Control', colors: 'WU', source: 'list' },
  ];

  it('makes a column per own deck, most games first, ties by name', () => {
    const model = buildDeckGrid(
      [
        ...rows,
        row({ deck_name: 'Abzan Rally', opponent_deck: 'Lifegain', games: 1, wins: 1 }),
      ],
      info,
    );
    // Boros 7, Dimir 7, Abzan 1, Azorius Ward 1.
    expect(model.columns).toEqual(['Boros Mouse', 'Dimir Tempo', 'Abzan Rally', 'Azorius Ward']);
  });

  it('cuts the columns to maxColumns, and the total still sums every own deck', () => {
    const model = buildDeckGrid(rows, info, { maxColumns: 2 });
    expect(model.columns).toEqual(['Boros Mouse', 'Dimir Tempo']);
    const control = model.rows.find((item) => item.label === 'Azorius Control');
    expect(control?.total).toEqual({ games: 6, wins: 3, losses: 3 });
    expect(control?.games).toBe(6);
    expect(control?.cells).toEqual({ 'Dimir Tempo': { games: 5, wins: 2, losses: 3 } });
  });

  it('defaults to MAX_DECK_COLUMNS columns', () => {
    const many = Array.from({ length: 9 }, (_, index) =>
      row({ deck_name: `Deck ${index}`, opponent_deck: 'Lifegain', games: 10 - index, wins: 1 }),
    );
    expect(buildDeckGrid(many).columns).toHaveLength(MAX_DECK_COLUMNS);
  });

  it('builds a row per opponent deck with its cells, colours and source', () => {
    const model = buildDeckGrid(rows, info);
    const lifegain = model.rows.find((item) => item.label === 'Lifegain');
    expect(lifegain).toEqual({
      key: 'Lifegain',
      label: 'Lifegain',
      names: ['Lifegain'],
      colors: 'W',
      source: 'rule',
      opensFocus: true,
      notNamed: false,
      games: 6,
      total: { games: 6, wins: 3, losses: 3 },
      cells: {
        'Boros Mouse': { games: 4, wins: 3, losses: 1 },
        'Dimir Tempo': { games: 2, wins: 0, losses: 2 },
      },
    });
  });

  it('orders the rows by games, with "Not named" last', () => {
    const model = buildDeckGrid(rows, info);
    expect(labels(model.rows)).toEqual(['Azorius Control', 'Lifegain', NOT_NAMED]);
    expect(model.totalGames).toBe(15);
    expect(model.maxGames).toBe(6);
  });

  it('gives the "Not named" row its own key and no focus', () => {
    const notNamed = buildDeckGrid(rows, info).rows.find((item) => item.notNamed);
    expect(notNamed).toMatchObject({
      key: '\u0000not-named',
      label: NOT_NAMED,
      opensFocus: false,
      notNamed: true,
      colors: '',
      source: null,
    });
  });

  it('leaves colours empty and the source null without info', () => {
    for (const missing of [undefined, null, []]) {
      const lifegain = buildDeckGrid(rows, missing).rows.find((item) => item.label === 'Lifegain');
      expect(lifegain?.colors).toBe('');
      expect(lifegain?.source).toBeNull();
    }
  });

  it('is empty for a missing list or rows in an older shape', () => {
    const empty: OpponentGridModel = { columns: [], rows: [], totalGames: 0, maxGames: 0 };
    expect(buildDeckGrid(null)).toEqual(empty);
    expect(buildDeckGrid(undefined)).toEqual(empty);
    const older = [{ deck_name: 'Boros Mouse', opponent: 'Someone', wins: 1 }] as unknown as MatchupRow[];
    expect(buildDeckGrid(older, info)).toEqual(empty);
  });

  it('scales the faced bar to the named rows, though "Not named" has the most games', () => {
    const model = buildDeckGrid(
      [
        row({ deck_name: 'Boros Mouse', opponent_deck: null, games: 20, wins: 10, losses: 10 }),
        row({ deck_name: 'Boros Mouse', opponent_deck: 'Lifegain', games: 6, wins: 3, losses: 3 }),
        row({ deck_name: 'Boros Mouse', opponent_deck: 'Burn', games: 2, wins: 1, losses: 1 }),
      ],
      info,
    );
    expect(model.maxGames).toBe(6);
    expect(model.totalGames).toBe(28);
    expect(buildDeckGrid([row({ opponent_deck: null, games: 3, wins: 1 })]).maxGames).toBe(0);
  });

  it('makes one column for one own deck', () => {
    const model = buildDeckGrid(
      [
        row({ deck_name: 'Boros Mouse', opponent_deck: 'Lifegain', games: 2, wins: 2 }),
        row({ deck_name: 'Boros Mouse', opponent_deck: 'Azorius Control', games: 1, losses: 1 }),
      ],
      info,
    );
    expect(model.columns).toEqual(['Boros Mouse']);
  });
});

describe('buildColorGrid', () => {
  const totals: OpponentColorRow[] = [
    { color_label: 'Azorius', colors: 'WU', games: 6, wins: 4, losses: 2, win_rate: 66.7, pct_of_games: 66.7 },
    { color_label: 'Mono-Red', colors: 'R', games: 3, wins: 1, losses: 1, win_rate: 50, pct_of_games: 33.3 },
  ];
  const byDeck: OpponentColorDeckRow[] = [
    { color_label: 'Azorius', colors: 'WU', deck_name: 'Boros Mouse', games: 4, wins: 3, losses: 1 },
    { color_label: 'Azorius', colors: 'WU', deck_name: 'Dimir Tempo', games: 2, wins: 1, losses: 1 },
    { color_label: 'Mono-Red', colors: 'R', deck_name: 'Dimir Tempo', games: 3, wins: 1, losses: 1 },
  ];

  it('makes one row per colour combination, its total from the totals', () => {
    const model = buildColorGrid(totals, byDeck);
    expect(labels(model.rows)).toEqual(['Azorius', 'Mono-Red']);
    const [azorius, red] = model.rows;
    expect(azorius.total).toEqual({ games: 6, wins: 4, losses: 2 });
    expect(azorius.games).toBe(6);
    expect(azorius.colors).toBe('WU');
    expect(red.total).toEqual({ games: 3, wins: 1, losses: 1 });
    expect(model.totalGames).toBe(9);
    expect(model.maxGames).toBe(6);
  });

  it('takes the cells and columns from the rows by deck', () => {
    const model = buildColorGrid(totals, byDeck);
    expect(model.columns).toEqual(['Dimir Tempo', 'Boros Mouse']);
    expect(model.rows[0].cells).toEqual({
      'Boros Mouse': { games: 4, wins: 3, losses: 1 },
      'Dimir Tempo': { games: 2, wins: 1, losses: 1 },
    });
    expect(model.rows[1].cells).toEqual({ 'Dimir Tempo': { games: 3, wins: 1, losses: 1 } });
    expect(buildColorGrid(totals, byDeck, 1).columns).toEqual(['Dimir Tempo']);
  });

  it('has rows and no columns without the rows by deck', () => {
    for (const missing of [undefined, null]) {
      const model = buildColorGrid(totals, missing);
      expect(model.columns).toEqual([]);
      expect(model.rows).toHaveLength(2);
      expect(model.rows.every((item) => Object.keys(item.cells).length === 0)).toBe(true);
    }
  });

  it('opens no focus', () => {
    const model = buildColorGrid(totals, byDeck);
    expect(model.rows.every((item) => !item.opensFocus && !item.notNamed && item.source === null)).toBe(true);
  });

  it('is empty for a missing list', () => {
    expect(buildColorGrid(null, byDeck)).toEqual({ columns: [], rows: [], totalGames: 0, maxGames: 0 });
    expect(buildColorGrid(undefined)).toEqual({ columns: [], rows: [], totalGames: 0, maxGames: 0 });
  });
});

describe('sortGridRows', () => {
  const notNamed = gridRow({
    label: NOT_NAMED,
    key: '\u0000not-named',
    notNamed: true,
    opensFocus: false,
    total: cell(9, 0, 20),
    cells: { Boros: cell(9, 0, 20) },
  });
  const alpha = gridRow({ label: 'Alpha', total: cell(3, 1), cells: { Boros: cell(1, 1) } });
  const bravo = gridRow({ label: 'Bravo', total: cell(1, 5), cells: { Boros: cell(1, 4) } });
  const charlie = gridRow({ label: 'Charlie', total: cell(0, 0, 3) });
  const delta = gridRow({ label: 'Delta', total: cell(2, 2) });
  const all = [notNamed, alpha, bravo, charlie, delta];

  it('orders by games, most first, by default', () => {
    expect(labels(sortGridRows(all, { key: 'games', direction: 'desc' }))).toEqual([
      'Bravo',
      'Alpha',
      'Delta',
      'Charlie',
      NOT_NAMED,
    ]);
    expect(labels(sortGridRows(all, { key: 'games', direction: 'asc' }))).toEqual([
      'Charlie',
      'Alpha',
      'Delta',
      'Bravo',
      NOT_NAMED,
    ]);
  });

  it('sorts by label', () => {
    expect(labels(sortGridRows(all, { key: 'label', direction: 'asc' }))).toEqual([
      'Alpha',
      'Bravo',
      'Charlie',
      'Delta',
      NOT_NAMED,
    ]);
    expect(labels(sortGridRows(all, { key: 'label', direction: 'desc' }))).toEqual([
      'Delta',
      'Charlie',
      'Bravo',
      'Alpha',
      NOT_NAMED,
    ]);
  });

  it('sorts by win rate, rows with no decided games last both ways', () => {
    expect(labels(sortGridRows(all, { key: 'total', direction: 'desc' }))).toEqual([
      'Alpha',
      'Delta',
      'Bravo',
      'Charlie',
      NOT_NAMED,
    ]);
    expect(labels(sortGridRows(all, { key: 'total', direction: 'asc' }))).toEqual([
      'Bravo',
      'Delta',
      'Alpha',
      'Charlie',
      NOT_NAMED,
    ]);
  });

  it('sorts a deck column by games with that deck, rows without it last both ways', () => {
    // Without a Boros cell, Delta (4 games) comes before Charlie (3).
    expect(labels(sortGridRows(all, { key: 'deck:Boros', direction: 'desc' }))).toEqual([
      'Bravo',
      'Alpha',
      'Delta',
      'Charlie',
      NOT_NAMED,
    ]);
    expect(labels(sortGridRows(all, { key: 'deck:Boros', direction: 'asc' }))).toEqual([
      'Alpha',
      'Bravo',
      'Delta',
      'Charlie',
      NOT_NAMED,
    ]);
  });

  it('breaks ties by games, most first, then label', () => {
    const echo = gridRow({ label: 'Echo', total: cell(3, 1, 6) });
    const foxtrot = gridRow({ label: 'Foxtrot', total: cell(3, 1) });
    const golf = gridRow({ label: 'Golf', total: cell(3, 1) });
    expect(labels(sortGridRows([golf, foxtrot, echo], { key: 'total', direction: 'asc' }))).toEqual([
      'Echo',
      'Foxtrot',
      'Golf',
    ]);
    expect(labels(sortGridRows([golf, foxtrot, echo], { key: 'total', direction: 'desc' }))).toEqual([
      'Echo',
      'Foxtrot',
      'Golf',
    ]);
  });

  it('leaves its input alone', () => {
    const input = [...all];
    sortGridRows(input, { key: 'label', direction: 'asc' });
    expect(input).toEqual(all);
  });
});

describe('cellTint', () => {
  it('has no tint with no decided games', () => {
    expect(cellTint({ games: 0, wins: 0, losses: 0 })).toEqual({ tone: 'none', strength: 0 });
    expect(cellTint({ games: 2, wins: 0, losses: 0 })).toEqual({ tone: 'none', strength: 0 });
  });

  it('is full strength at five decided games either way', () => {
    const win = cellTint(cell(5, 0));
    expect(win.tone).toBe('win');
    expect(win.strength).toBeCloseTo(0.55, 3);
    const loss = cellTint(cell(0, 5));
    expect(loss.tone).toBe('loss');
    expect(loss.strength).toBeCloseTo(0.55, 3);
  });

  it('grows with the games behind it', () => {
    const one = cellTint(cell(1, 0));
    expect(one.tone).toBe('win');
    expect(one.strength).toBeCloseTo(0.11, 3);
  });

  it('grows with the distance from an even record', () => {
    const sixty = cellTint(cell(3, 2));
    expect(sixty.tone).toBe('win');
    expect(sixty.strength).toBeCloseTo(0.08 + (10 / 30) * 0.47, 3);
  });

  it('is even at an even record', () => {
    const even = cellTint(cell(2, 2));
    expect(even.tone).toBe('even');
    expect(even.strength).toBeCloseTo(0.08 * 0.8, 3);
  });
});

describe('cellRate', () => {
  it('prints the win rate', () => {
    expect(cellRate(cell(4, 2))).toEqual({ text: '67%', low: false });
  });

  it('brackets a rate over fewer than five decided games', () => {
    expect(cellRate(cell(1, 0))).toEqual({ text: '(100%)', low: true });
  });

  it('is null with no decided games', () => {
    expect(cellRate({ games: 3, wins: 0, losses: 0 })).toBeNull();
    expect(cellRate({ games: 0, wins: 0, losses: 0 })).toBeNull();
  });
});

describe('matchupHighlights', () => {
  function model(rows: GridRow[]): OpponentGridModel {
    return { columns: [], rows, totalGames: 0, maxGames: 0 };
  }

  it('looks only at rows that open', () => {
    const notNamed = gridRow({
      label: NOT_NAMED,
      notNamed: true,
      opensFocus: false,
      total: cell(20, 0, 40),
    });
    const lifegain = gridRow({ label: 'Lifegain', total: cell(6, 4, 12) });
    const burn = gridRow({ label: 'Burn', total: cell(2, 8) });
    const highlights = matchupHighlights(model([notNamed, lifegain, burn]));
    expect(highlights.mostFaced?.label).toBe('Lifegain');
    expect(highlights.best?.label).toBe('Lifegain');
    expect(highlights.toughest?.label).toBe('Burn');
  });

  it('picks the most faced by games', () => {
    const highlights = matchupHighlights(
      model([gridRow({ label: 'Lifegain', total: cell(1, 1, 3) }), gridRow({ label: 'Burn', total: cell(1, 1, 4) })]),
    );
    expect(highlights.mostFaced?.label).toBe('Burn');
  });

  it('takes a lower floor for the deck page', () => {
    expect(DECK_HIGHLIGHT_MIN_GAMES).toBe(5);
    const rows = model([
      gridRow({ label: 'Auras', total: cell(7, 0) }),
      gridRow({ label: 'Landfall', total: cell(3, 2) }),
      gridRow({ label: 'Doomsday', total: cell(0, 2) }),
    ]);
    expect(matchupHighlights(rows).best).toBeNull();
    const deck = matchupHighlights(rows, DECK_HIGHLIGHT_MIN_GAMES);
    expect(deck.best?.label).toBe('Auras');
    expect(deck.toughest?.label).toBe('Landfall');
  });

  it('needs eight decided games for best and toughest', () => {
    const highlights = matchupHighlights(
      model([
        gridRow({ label: 'Lifegain', total: cell(7, 0, 12) }),
        gridRow({ label: 'Burn', total: cell(4, 4) }),
        gridRow({ label: 'Elves', total: cell(2, 6) }),
      ]),
    );
    expect(highlights.mostFaced?.label).toBe('Lifegain');
    expect(highlights.best?.label).toBe('Burn');
    expect(highlights.toughest?.label).toBe('Elves');
  });

  it('breaks a tie in win rate towards more games', () => {
    const highlights = matchupHighlights(
      model([
        gridRow({ label: 'Lifegain', total: cell(6, 2) }),
        gridRow({ label: 'Burn', total: cell(9, 3) }),
        gridRow({ label: 'Elves', total: cell(2, 6) }),
        gridRow({ label: 'Mill', total: cell(3, 9) }),
      ]),
    );
    expect(highlights.best?.label).toBe('Burn');
    expect(highlights.toughest?.label).toBe('Mill');
  });

  it('has no toughest when every qualifying deck has the best one’s rate', () => {
    const highlights = matchupHighlights(
      model([
        gridRow({ label: 'Lifegain', total: cell(4, 4) }),
        gridRow({ label: 'Burn', total: cell(5, 5) }),
        gridRow({ label: 'Elves', total: cell(6, 6) }),
      ]),
    );
    expect(highlights.best?.label).toBe('Elves');
    expect(highlights.toughest).toBeNull();
  });

  it('gives best and no toughest for one qualifying row', () => {
    const highlights = matchupHighlights(
      model([gridRow({ label: 'Lifegain', total: cell(3, 5) }), gridRow({ label: 'Burn', total: cell(1, 1) })]),
    );
    expect(highlights.best?.label).toBe('Lifegain');
    expect(highlights.toughest).toBeNull();
  });

  it('gives neither with no qualifying row, and nothing for no rows', () => {
    const highlights = matchupHighlights(model([gridRow({ label: 'Lifegain', total: cell(3, 4) })]));
    expect(highlights.mostFaced?.label).toBe('Lifegain');
    expect(highlights.best).toBeNull();
    expect(highlights.toughest).toBeNull();
    expect(matchupHighlights(model([]))).toEqual({ mostFaced: null, best: null, toughest: null });
  });
});

describe('buildDeckGrid grouping', () => {
  const rows = [
    row({ deck_name: 'Boros Mouse', opponent_deck: 'Mono-White Lifegain', games: 4, wins: 3, losses: 1 }),
    row({ deck_name: 'Dimir Tempo', opponent_deck: 'Mono-White Lifegain', games: 2, wins: 0, losses: 2 }),
    row({ deck_name: 'Boros Mouse', opponent_deck: 'Orzhov Lifegain', games: 3, wins: 1, losses: 2 }),
    row({ deck_name: 'Dimir Tempo', opponent_deck: 'Azorius Control', games: 5, wins: 2, losses: 3 }),
    row({ deck_name: 'Dimir Tempo', opponent_deck: 'Dimir Control', games: 2, wins: 2, losses: 0 }),
    row({ deck_name: 'Boros Mouse', opponent_deck: null, games: 3, wins: 1, losses: 1 }),
  ];
  const info: MatchupDeckInfo[] = [
    { opponent_deck: 'Mono-White Lifegain', colors: 'W', source: 'rule', type: 'Lifegain', group: 'Lifegain' },
    { opponent_deck: 'Orzhov Lifegain', colors: 'WB', source: 'rule', type: 'Lifegain', group: 'Lifegain' },
    { opponent_deck: 'Azorius Control', colors: 'WU', source: 'list', type: 'Control', group: 'Azorius Control' },
    { opponent_deck: 'Dimir Control', colors: 'UB', source: 'ai', type: 'Control', group: 'Dimir Control' },
  ];

  it('merges names of one archetype into a row and keeps role types apart by colour', () => {
    const model = buildDeckGrid(rows, info, { grouping: 'archetype' });
    expect(labels(model.rows)).toEqual(['Lifegain', 'Azorius Control', 'Dimir Control', NOT_NAMED]);
    const lifegain = model.rows[0];
    expect(lifegain.names).toEqual(['Mono-White Lifegain', 'Orzhov Lifegain']);
    expect(lifegain.games).toBe(9);
    expect(lifegain.total).toEqual({ games: 9, wins: 4, losses: 5 });
    expect(lifegain.cells).toEqual({
      'Boros Mouse': { games: 7, wins: 4, losses: 3 },
      'Dimir Tempo': { games: 2, wins: 0, losses: 2 },
    });
    // The pips are the most-faced name's; every name shares the source.
    expect(lifegain.colors).toBe('W');
    expect(lifegain.source).toBe('rule');
    expect(lifegain.opensFocus).toBe(true);
    expect(model.totalGames).toBe(19);
    expect(model.maxGames).toBe(9);
  });

  it('labels a group of one name with that name', () => {
    const model = buildDeckGrid(rows, info, { grouping: 'archetype' });
    const control = model.rows.find((item) => item.label === 'Azorius Control');
    expect(control?.names).toEqual(['Azorius Control']);
    expect(control?.source).toBe('list');
    const single = buildDeckGrid([rows[2]], info, { grouping: 'archetype' });
    expect(labels(single.rows)).toEqual(['Orzhov Lifegain']);
    expect(single.rows[0].colors).toBe('WB');
  });

  it('shows no source when the names in a group differ in source', () => {
    const mixed = info.map((item) => (item.opponent_deck === 'Orzhov Lifegain' ? { ...item, source: 'ai' } : item));
    const lifegain = buildDeckGrid(rows, mixed, { grouping: 'archetype' }).rows[0];
    expect(lifegain.label).toBe('Lifegain');
    expect(lifegain.source).toBeNull();
  });

  it('puts groups differing only in case in one row', () => {
    const cased = [
      ...info,
      { opponent_deck: 'mono-black lifegain', colors: 'B', source: 'user', type: 'lifegain', group: 'lifegain' },
    ];
    const model = buildDeckGrid(
      [...rows, row({ deck_name: 'Boros Mouse', opponent_deck: 'mono-black lifegain', games: 1, wins: 1 })],
      cased,
      { grouping: 'archetype' },
    );
    const lifegain = model.rows[0];
    expect(lifegain.label).toBe('Lifegain');
    expect(lifegain.names).toEqual(['Mono-White Lifegain', 'Orzhov Lifegain', 'mono-black lifegain']);
    expect(lifegain.games).toBe(10);
  });

  it('shows exact names when asked, and by default', () => {
    for (const model of [buildDeckGrid(rows, info, { grouping: 'exact' }), buildDeckGrid(rows, info)]) {
      expect(labels(model.rows)).toEqual([
        'Mono-White Lifegain',
        'Azorius Control',
        'Orzhov Lifegain',
        'Dimir Control',
        NOT_NAMED,
      ]);
      expect(model.rows[0].names).toEqual(['Mono-White Lifegain']);
      expect(model.rows[0].key).toBe('Mono-White Lifegain');
    }
  });

  it('falls back to exact names for a payload without group', () => {
    const older = info.map(({ opponent_deck, colors, source }) => ({ opponent_deck, colors, source }));
    const model = buildDeckGrid(rows, older, { grouping: 'archetype' });
    expect(labels(model.rows)).toEqual([
      'Mono-White Lifegain',
      'Azorius Control',
      'Orzhov Lifegain',
      'Dimir Control',
      NOT_NAMED,
    ]);
    expect(model.rows.find((item) => item.notNamed)?.names).toEqual([]);
    expect(hasGroups(older)).toBe(false);
    expect(hasGroups(info)).toBe(true);
    expect(hasGroups(undefined)).toBe(false);
    expect(hasGroups([{ opponent_deck: 'X', colors: '', source: 'ai', group: '  ' }])).toBe(false);
  });

  it('uses the groups for the tiles', () => {
    const many = [
      ...rows,
      row({ deck_name: 'Boros Mouse', opponent_deck: 'Orzhov Lifegain', games: 6, wins: 1, losses: 5 }),
    ];
    const grouped = matchupHighlights(buildDeckGrid(many, info, { grouping: 'archetype' }));
    expect(grouped.mostFaced?.label).toBe('Lifegain');
    expect(grouped.mostFaced?.games).toBe(15);
    const exact = matchupHighlights(buildDeckGrid(many, info, { grouping: 'exact' }));
    expect(exact.mostFaced?.label).toBe('Orzhov Lifegain');
  });

  it('searches a row by its label or any name in it, never Not named', () => {
    const model = buildDeckGrid(rows, info, { grouping: 'archetype' });
    const [lifegain] = model.rows;
    const notNamed = model.rows.find((item) => item.notNamed) as GridRow;
    expect(matchesSearch(lifegain, 'lifegain')).toBe(true);
    expect(matchesSearch(lifegain, 'orzhov')).toBe(true);
    expect(matchesSearch(lifegain, 'mono-white')).toBe(true);
    expect(matchesSearch(lifegain, 'control')).toBe(false);
    expect(matchesSearch(lifegain, '')).toBe(true);
    expect(matchesSearch(notNamed, 'not')).toBe(false);
    expect(matchesSearch(notNamed, '')).toBe(true);
  });
});

describe('rowsAgainst', () => {
  const rows = [
    row({ deck_name: 'Boros Mouse', opponent_deck: 'Mono-White Lifegain', games: 4, wins: 3, losses: 1 }),
    row({ deck_name: 'Dimir Tempo', opponent_deck: 'Mono-White Lifegain', games: 2, wins: 0, losses: 2 }),
    row({
      deck_name: 'Boros Mouse',
      opponent_deck: 'Orzhov Lifegain',
      games: 3,
      wins: 1,
      losses: 1,
      g1_wins: 1,
      later_losses: 1,
    }),
    row({ deck_name: 'Boros Mouse', opponent_deck: 'Azorius Control', games: 5, wins: 2, losses: 3 }),
  ];

  it('keeps the rows as they are for one name', () => {
    expect(rowsAgainst(rows, ['Mono-White Lifegain'])).toEqual([rows[0], rows[1]]);
  });

  it('sums each of your decks over every name', () => {
    expect(rowsAgainst(rows, ['Mono-White Lifegain', 'Orzhov Lifegain'])).toEqual([
      {
        ...rows[0],
        games: 7,
        wins: 4,
        losses: 2,
        win_rate: (100 * 4) / 6,
        g1_wins: 1,
        later_losses: 1,
      },
      rows[1],
    ]);
    expect(rowsAgainst(rows, [])).toEqual([]);
  });
});

describe('grouping storage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('defaults to Archetype and remembers the choice', () => {
    expect(GROUPING_STORAGE_KEY).toBe('tapps.overview.opponentsGrouping');
    expect(readGrouping()).toBe('archetype');
    storeGrouping('exact');
    expect(localStorage.getItem(GROUPING_STORAGE_KEY)).toBe('exact');
    expect(readGrouping()).toBe('exact');
    localStorage.setItem(GROUPING_STORAGE_KEY, 'something else');
    expect(readGrouping()).toBe('archetype');
  });

  it('falls back to Archetype when storage throws, and storing never throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(readGrouping()).toBe('archetype');
    expect(() => storeGrouping('exact')).not.toThrow();
  });
});

describe('fetchMatchupDetail', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(response: Response) {
    const fetchSpy = vi.fn<typeof fetch>(async () => response);
    vi.stubGlobal('fetch', fetchSpy);
    return fetchSpy;
  }

  it('requests the matchup with the name and filters encoded', async () => {
    const body = { opponent_deck: 'R&D "Burn" #1' };
    const fetchSpy = stubFetch(new Response(JSON.stringify(body), { status: 200 }));
    const name = 'R&D "Burn" #1';
    const detail = await fetchMatchupDetail(name, { deck: 'Boros & Co', days: 30, format: 'Standard' });
    expect(detail).toEqual(body);
    const url = String(fetchSpy.mock.calls[0][0]);
    const [path, query] = url.split('?');
    expect(path).toBe('/api/matchup');
    expect(query).not.toContain('#');
    const params = new URLSearchParams(query);
    expect(params.get('opponent_deck')).toBe(name);
    expect(params.get('deck')).toBe('Boros & Co');
    expect(params.get('days')).toBe('30');
    expect(params.get('format')).toBe('Standard');
  });

  it('repeats opponent_deck for each name of a group', async () => {
    const fetchSpy = stubFetch(new Response('{}', { status: 200 }));
    await fetchMatchupDetail(['Mono-White Lifegain', 'R&D "Burn" #1'], { days: 7 });
    const params = new URLSearchParams(String(fetchSpy.mock.calls[0][0]).split('?')[1]);
    expect(params.getAll('opponent_deck')).toEqual(['Mono-White Lifegain', 'R&D "Burn" #1']);
    expect(params.get('days')).toBe('7');
  });

  it('names the first name in a 404 for a group', async () => {
    stubFetch(new Response('{}', { status: 404 }));
    const failure = fetchMatchupDetail(['Orzhov Lifegain', 'Mono-White Lifegain']);
    await expect(failure).rejects.toThrow('No games against Orzhov Lifegain in view.');
  });

  it('sends only the name without filters, and passes the signal', async () => {
    const fetchSpy = stubFetch(new Response('{}', { status: 200 }));
    const controller = new AbortController();
    await fetchMatchupDetail('Lifegain', undefined, controller.signal);
    expect(String(fetchSpy.mock.calls[0][0])).toBe('/api/matchup?opponent_deck=Lifegain');
    expect(fetchSpy.mock.calls[0][1]?.signal).toBe(controller.signal);
  });

  it('rejects a 404 with a MatchupNotFoundError', async () => {
    stubFetch(new Response('{"error": "not found"}', { status: 404 }));
    const failure = fetchMatchupDetail('Lifegain');
    await expect(failure).rejects.toBeInstanceOf(MatchupNotFoundError);
    await expect(failure).rejects.toThrow('No games against Lifegain in view.');
  });

  it('asks for a group by its name alone', async () => {
    const fetchSpy = stubFetch(new Response('{}', { status: 200 }));
    await fetchMatchupDetail({ group: "Rakdos Sac / Kiki's" }, { deck: 'Boros Mouse', since: '2026-06-01' });
    const params = new URLSearchParams(String(fetchSpy.mock.calls[0][0]).split('?')[1]);
    expect(params.get('group')).toBe("Rakdos Sac / Kiki's");
    expect(params.getAll('opponent_deck')).toEqual([]);
    expect(params.get('deck')).toBe('Boros Mouse');
    expect(params.get('since')).toBe('2026-06-01');
  });

  it('rejects a 400 (no deck named) with a MatchupNotFoundError naming the group', async () => {
    stubFetch(new Response('Missing', { status: 400 }));
    const failure = fetchMatchupDetail({ group: 'Lifegain' });
    await expect(failure).rejects.toBeInstanceOf(MatchupNotFoundError);
    await expect(failure).rejects.toThrow('No games against Lifegain in view.');
  });

  it('rejects any other failure with a plain error', async () => {
    stubFetch(new Response('oops', { status: 500 }));
    const failure = fetchMatchupDetail('Lifegain');
    await expect(failure).rejects.toThrow('Dashboard API returned 500');
    await expect(failure).rejects.not.toBeInstanceOf(MatchupNotFoundError);
  });
});
