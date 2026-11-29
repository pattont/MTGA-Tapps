import type { MatchupDeckInfo, MatchupRow, OpponentColorDeckRow, OpponentColorRow } from './api';
import { LOW_SAMPLE, rateOf, usableMatchupRows } from './matchups';

/** A cell's tint is at full strength from this many decided games. */
export const GRID_FULL_TINT_GAMES = 5;
/** Your most played decks shown as columns beside "All your decks". */
export const MAX_DECK_COLUMNS = 7;
/** Best and Toughest matchup need this many decided games (the Best Deck floor). */
export const HIGHLIGHT_MIN_GAMES = 8;
export const NOT_NAMED = 'Not named';
const NOT_NAMED_KEY = '\u0000not-named';

/** What the name tag says about where an opponent deck's name came from. */
export const SOURCE_LABELS: Record<string, string> = {
  list: 'Meta list',
  rule: 'Archetype',
  role: 'Deck type',
  makeup: 'Deck type',
  ai: 'Deck AI',
};

export interface GridCell {
  games: number;
  wins: number;
  losses: number;
}

export interface GridRow {
  key: string;
  label: string;
  /** WUBRG letters; '' when unknown. */
  colors: string;
  source: string | null;
  /** Whether the row opens the focus view for its deck. */
  opensFocus: boolean;
  notNamed: boolean;
  games: number;
  /** Every one of your decks, columns or not. */
  total: GridCell;
  /** By your deck name, for the column decks only; no entry means no games. */
  cells: Record<string, GridCell>;
}

export interface OpponentGridModel {
  /** Your deck names, most games first. */
  columns: string[];
  rows: GridRow[];
  totalGames: number;
  /** The most games of any named row, for the faced bar ("Not named" would flatten it). */
  maxGames: number;
}

export type GridSortKey = 'label' | 'games' | 'total' | `deck:${string}`;

export interface GridSort {
  key: GridSortKey;
  direction: 'asc' | 'desc';
}

const DEFAULT_SORT: GridSort = { key: 'games', direction: 'desc' };

function emptyCell(): GridCell {
  return { games: 0, wins: 0, losses: 0 };
}

function addTo(target: GridCell, source: GridCell): void {
  target.games += source.games;
  target.wins += source.wins;
  target.losses += source.losses;
}

function asCell(source: GridCell): GridCell {
  return { games: source.games, wins: source.wins, losses: source.losses };
}

/** Your deck names by games over every row, most first, ties by name. */
function deckColumns(rows: readonly { deck_name: string; games: number }[], maxColumns: number): string[] {
  const games = new Map<string, number>();
  for (const row of rows) {
    games.set(row.deck_name, (games.get(row.deck_name) ?? 0) + row.games);
  }
  return [...games]
    .sort(([leftName, left], [rightName, right]) => right - left || leftName.localeCompare(rightName))
    .slice(0, Math.max(0, maxColumns))
    .map(([name]) => name);
}

function finish(columns: string[], rows: GridRow[]): OpponentGridModel {
  return {
    columns,
    rows: sortGridRows(rows, DEFAULT_SORT),
    totalGames: rows.reduce((total, row) => total + row.games, 0),
    maxGames: rows.reduce((most, row) => (row.notNamed ? most : Math.max(most, row.games)), 0),
  };
}

/** Opponent decks down the side, your decks across the top. */
export function buildDeckGrid(
  rows: MatchupRow[] | null | undefined,
  info?: MatchupDeckInfo[] | null,
  maxColumns: number = MAX_DECK_COLUMNS,
): OpponentGridModel {
  const usable = usableMatchupRows(rows);
  const columns = deckColumns(usable, maxColumns);
  const shown = new Set(columns);
  const infoByName = new Map((Array.isArray(info) ? info : []).map((item) => [item.opponent_deck, item]));
  const byOpponent = new Map<string | null, GridRow>();
  for (const row of usable) {
    let gridRow = byOpponent.get(row.opponent_deck);
    if (!gridRow) {
      const notNamed = row.opponent_deck === null;
      const details = notNamed ? undefined : infoByName.get(row.opponent_deck ?? '');
      gridRow = {
        key: row.opponent_deck ?? NOT_NAMED_KEY,
        label: row.opponent_deck ?? NOT_NAMED,
        colors: details?.colors ?? '',
        source: details?.source ?? null,
        opensFocus: !notNamed,
        notNamed,
        games: 0,
        total: emptyCell(),
        cells: {},
      };
      byOpponent.set(row.opponent_deck, gridRow);
    }
    const cell = asCell(row);
    addTo(gridRow.total, cell);
    gridRow.games = gridRow.total.games;
    if (shown.has(row.deck_name)) {
      const existing = gridRow.cells[row.deck_name];
      if (existing) {
        addTo(existing, cell);
      } else {
        gridRow.cells[row.deck_name] = cell;
      }
    }
  }
  return finish(columns, [...byOpponent.values()]);
}

/** Opponent colour combinations down the side, your decks across the top. */
export function buildColorGrid(
  totals: OpponentColorRow[] | null | undefined,
  byDeck?: OpponentColorDeckRow[] | null,
  maxColumns: number = MAX_DECK_COLUMNS,
): OpponentGridModel {
  const totalRows = Array.isArray(totals) ? totals : [];
  const labels = new Set(totalRows.map((total) => total.color_label));
  const deckRows = (Array.isArray(byDeck) ? byDeck : []).filter((row) => labels.has(row.color_label));
  const columns = deckColumns(deckRows, maxColumns);
  const shown = new Set(columns);
  const byLabel = new Map<string, OpponentColorDeckRow[]>();
  for (const deckRow of deckRows) {
    const group = byLabel.get(deckRow.color_label);
    if (group) {
      group.push(deckRow);
    } else {
      byLabel.set(deckRow.color_label, [deckRow]);
    }
  }
  const rows = totalRows.map((total): GridRow => {
    const cells: Record<string, GridCell> = {};
    for (const deckRow of byLabel.get(total.color_label) ?? []) {
      if (shown.has(deckRow.deck_name)) {
        const cell = cells[deckRow.deck_name];
        if (cell) {
          addTo(cell, deckRow);
        } else {
          cells[deckRow.deck_name] = asCell(deckRow);
        }
      }
    }
    return {
      key: total.color_label,
      label: total.color_label,
      colors: total.colors,
      source: null,
      opensFocus: false,
      notNamed: false,
      games: total.games,
      total: asCell(total),
      cells,
    };
  });
  return finish(columns, rows);
}

function sortValue(row: GridRow, key: GridSortKey): number | string | null {
  if (key === 'label') {
    return row.label;
  }
  if (key === 'games') {
    return row.games;
  }
  if (key === 'total') {
    return rateOf(row.total.wins, row.total.losses).rate;
  }
  const cell = row.cells[key.slice('deck:'.length)];
  return cell && cell.games > 0 ? cell.games : null;
}

/**
 * Rows in the order asked for. A row with no value for the key (no decided
 * games, no games with that deck) goes last either way, and "Not named"
 * after it; ties go to more games, then the label.
 */
export function sortGridRows(rows: GridRow[], sort: GridSort): GridRow[] {
  const sign = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((left, right) => {
    if (left.notNamed !== right.notNamed) {
      return left.notNamed ? 1 : -1;
    }
    const leftValue = sortValue(left, sort.key);
    const rightValue = sortValue(right, sort.key);
    if (leftValue === null || rightValue === null) {
      if (leftValue !== rightValue) {
        return leftValue === null ? 1 : -1;
      }
    } else if (leftValue !== rightValue) {
      const order =
        typeof leftValue === 'string' && typeof rightValue === 'string'
          ? leftValue.localeCompare(rightValue)
          : Number(leftValue) - Number(rightValue);
      if (order !== 0) {
        return sign * order;
      }
    }
    return right.games - left.games || left.label.localeCompare(right.label);
  });
}

/**
 * A cell's red-to-green tint: its tone from the win rate, its strength from
 * how far the rate is from even (full at 80% / 20%) and how many decided
 * games are behind it (full at GRID_FULL_TINT_GAMES).
 */
export function cellTint(cell: GridCell): { tone: 'win' | 'loss' | 'even' | 'none'; strength: number } {
  const decided = cell.wins + cell.losses;
  if (decided <= 0) {
    return { tone: 'none', strength: 0 };
  }
  const rate = (100 * cell.wins) / decided;
  const t = Math.min(1, Math.max(-1, (rate - 50) / 30));
  const k = Math.min(1, decided / GRID_FULL_TINT_GAMES);
  return {
    tone: rate > 50 ? 'win' : rate < 50 ? 'loss' : 'even',
    strength: (0.08 + Math.abs(t) * 0.47) * k,
  };
}

/** The printed win rate, bracketed and marked low under LOW_SAMPLE decided games. */
export function cellRate(cell: GridCell): { text: string; low: boolean } | null {
  const { rate } = rateOf(cell.wins, cell.losses);
  if (rate === null) {
    return null;
  }
  const text = `${Math.round(rate)}%`;
  const low = cell.wins + cell.losses < LOW_SAMPLE;
  return { text: low ? `(${text})` : text, low };
}

/** Rows by win rate, best first; ties to more games, then the label. */
function byRate(direction: 1 | -1) {
  return (left: GridRow, right: GridRow) =>
    direction *
      ((rateOf(right.total.wins, right.total.losses).rate ?? 0) -
        (rateOf(left.total.wins, left.total.losses).rate ?? 0)) ||
    right.games - left.games ||
    left.label.localeCompare(right.label);
}

/** The Most faced, Best matchup and Toughest matchup tiles, from rows that open. */
export function matchupHighlights(model: OpponentGridModel): {
  mostFaced: GridRow | null;
  best: GridRow | null;
  toughest: GridRow | null;
} {
  const open = model.rows.filter((row) => row.opensFocus);
  const mostFaced = sortGridRows(open, DEFAULT_SORT)[0] ?? null;
  const qualifying = open.filter((row) => row.total.wins + row.total.losses >= HIGHLIGHT_MIN_GAMES);
  const best = [...qualifying].sort(byRate(1))[0] ?? null;
  const lowest = qualifying.filter((row) => row !== best).sort(byRate(-1))[0] ?? null;
  // Nothing is toughest when it does no worse than the best.
  const rate = (row: GridRow) => rateOf(row.total.wins, row.total.losses).rate;
  const toughest = lowest && best && rate(lowest) !== rate(best) ? lowest : null;
  return { mostFaced, best, toughest };
}
