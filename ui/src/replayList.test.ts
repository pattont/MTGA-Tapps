import { beforeEach, describe, expect, it } from 'vitest';
import type { AllGamesRow } from './api';
import {
  NO_REPLAY_FILTERS,
  colorOptions,
  filterReplayRows,
  hasReplayFilters,
  readReplayListView,
  replayRecord,
  storeReplayListView,
} from './replayList';

function game(id: string, extra: Partial<AllGamesRow> = {}): AllGamesRow {
  return {
    game_id: id,
    started_at: '2026-06-05T10:00:00',
    deck_name: 'Golgari Food',
    format_label: 'Standard Best-of-1',
    outcome: 'win',
    mulligans: 0,
    duration_seconds: 300,
    total_turns: 8,
    cards_seen: 15,
    lands_seen: 6,
    land_seen_pct: 40,
    flood_reasons: [],
    is_flood: false,
    deck_colors: 'BG',
    opp_colors: 'UR',
    opponent_name: 'Rival',
    ...extra,
  };
}

const ROWS = [
  game('a'),
  game('b', { outcome: 'loss' }),
  game('c', { opp_colors: 'W', opponent_name: 'Quill' }),
  game('d', { deck_name: 'Mono-Red Burn', deck_colors: 'R', format_label: 'Historic Best-of-1' }),
  game('e', { outcome: 'draw', opp_colors: '' }),
];
const ids = (rows: AllGamesRow[]) => rows.map((row) => row.game_id);
const DEFAULT_SORT = { id: 'date', direction: 'desc' as const };

describe('filterReplayRows', () => {
  it('keeps everything with no filter', () => {
    expect(ids(filterReplayRows(ROWS, NO_REPLAY_FILTERS))).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(hasReplayFilters(NO_REPLAY_FILTERS)).toBe(false);
  });

  it('filters by result: a draw is neither a win nor a loss', () => {
    expect(ids(filterReplayRows(ROWS, { ...NO_REPLAY_FILTERS, result: 'win' }))).toEqual(['a', 'c', 'd']);
    expect(ids(filterReplayRows(ROWS, { ...NO_REPLAY_FILTERS, result: 'loss' }))).toEqual(['b']);
  });

  it('filters each side by its exact colors, whatever order the letters come in', () => {
    expect(ids(filterReplayRows(ROWS, { ...NO_REPLAY_FILTERS, mine: 'R' }))).toEqual(['d']);
    expect(ids(filterReplayRows(ROWS, { ...NO_REPLAY_FILTERS, mine: 'BG', theirs: 'UR' }))).toEqual(['a', 'b']);
    expect(ids(filterReplayRows([game('x', { deck_colors: 'GB' })], { ...NO_REPLAY_FILTERS, mine: 'BG' }))).toEqual(['x']);
  });

  it('searches your deck and the opponent, and joins with the format pill', () => {
    expect(ids(filterReplayRows(ROWS, { ...NO_REPLAY_FILTERS, query: ' QUILL ' }))).toEqual(['c']);
    expect(ids(filterReplayRows(ROWS, { ...NO_REPLAY_FILTERS, query: 'burn' }))).toEqual(['d']);
    expect(ids(filterReplayRows(ROWS, { ...NO_REPLAY_FILTERS, quick: 'historic' }))).toEqual(['d']);
    expect(hasReplayFilters({ ...NO_REPLAY_FILTERS, query: ' ' })).toBe(false);
    expect(hasReplayFilters({ ...NO_REPLAY_FILTERS, theirs: 'W' })).toBe(true);
  });

  it("finds a Brawl game by the opponent's commander, either partner or either face", () => {
    const rows = [
      ...ROWS,
      game('f', { format_label: 'Brawl', opponent_commanders: ['Tymna the Weaver', 'Thrasios, Triton Hero'] }),
      game('g', { format_label: 'Brawl', opponent_commanders: ['Etali, Primal Conqueror // Etali, Primal Sickness'] }),
    ];
    expect(ids(filterReplayRows(rows, { ...NO_REPLAY_FILTERS, query: 'thrasios' }))).toEqual(['f']);
    expect(ids(filterReplayRows(rows, { ...NO_REPLAY_FILTERS, query: 'tymna' }))).toEqual(['f']);
    expect(ids(filterReplayRows(rows, { ...NO_REPLAY_FILTERS, query: 'primal sickness' }))).toEqual(['g']);
    expect(ids(filterReplayRows(rows, { ...NO_REPLAY_FILTERS, query: 'etali' }))).toEqual(['g']);
  });
});

describe('colorOptions', () => {
  it('lists the combinations on record, most games first, leaving out games with no color', () => {
    expect(colorOptions(ROWS, 'mine')).toEqual([
      { value: 'BG', label: 'Golgari', games: 4 },
      { value: 'R', label: 'Mono-Red', games: 1 },
    ]);
    expect(colorOptions(ROWS, 'theirs').map((option) => `${option.label} ${option.games}`)).toEqual(['Izzet 3', 'Mono-White 1']);
  });
});

describe('replayRecord', () => {
  it('counts wins and losses of the games listed', () => {
    expect(replayRecord(ROWS)).toEqual({ text: '5 games · 3–1', words: '5 games: 3 wins, 1 loss' });
    expect(replayRecord([game('a')])).toEqual({ text: '1 game · 1–0', words: '1 game: 1 win, 0 losses' });
  });
});

describe('the remembered view', () => {
  beforeEach(() => sessionStorage.clear());

  it('starts fresh, and reads back what was stored', () => {
    expect(readReplayListView(DEFAULT_SORT)).toEqual({ filters: NO_REPLAY_FILTERS, sort: DEFAULT_SORT, page: 1 });
    const view = {
      filters: { quick: 'standard', query: 'food', result: 'loss' as const, mine: 'BG', theirs: 'UR' },
      sort: { id: 'deck', direction: 'asc' as const },
      page: 3,
    };
    storeReplayListView(view);
    expect(readReplayListView(DEFAULT_SORT)).toEqual(view);
  });

  it('reads anything broken as a fresh view', () => {
    sessionStorage.setItem('tapps.replayList.view', '{not json');
    expect(readReplayListView(DEFAULT_SORT).filters).toEqual(NO_REPLAY_FILTERS);
    sessionStorage.setItem('tapps.replayList.view', JSON.stringify({ filters: { result: 'maybe', mine: 7 }, sort: { id: 3 }, page: -2 }));
    expect(readReplayListView(DEFAULT_SORT)).toEqual({ filters: NO_REPLAY_FILTERS, sort: DEFAULT_SORT, page: 1 });
  });
});
