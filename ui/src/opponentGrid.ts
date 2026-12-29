import type { MatchupDeckInfo, MatchupRow, OpponentColorDeckRow, OpponentColorRow, SnapshotFilters } from './api';
import { LOW_SAMPLE, rateOf, usableMatchupRows } from './matchups';
import { matchupRouteHash } from './routes';

/** A cell's tint is at full strength from this many decided games. */
export const GRID_FULL_TINT_GAMES = 5;
/** Your most played decks shown as columns beside "All your decks". */
export const MAX_DECK_COLUMNS = 7;
/** Best and Toughest matchup need this many decided games (the Best Deck floor). */
export const HIGHLIGHT_MIN_GAMES = 8;
/** The deck page's floor for the same tiles: one deck meets each opponent far less often. */
export const DECK_HIGHLIGHT_MIN_GAMES = LOW_SAMPLE;
export const NOT_NAMED = 'Not named';
const NOT_NAMED_KEY = '\u0000not-named';

/** What the name tag says about where an opponent deck's name came from. */
export const SOURCE_LABELS: Record<string, string> = {
  list: 'Meta list',
  rule: 'Archetype',
  role: 'Deck type',
  makeup: 'Deck type',
  ai: 'Deck AI',
  user: 'Yours',
  renamed: 'Renamed',
};

/** Opponent decks one row per archetype, or one row per exact name. */
export type OpponentGrouping = 'archetype' | 'exact';
export const GROUPING_STORAGE_KEY = 'tapps.overview.opponentsGrouping';

/** The remembered grouping; Archetype unless Exact name was chosen. */
export function readGrouping(): OpponentGrouping {
  try {
    return localStorage.getItem(GROUPING_STORAGE_KEY) === 'exact' ? 'exact' : 'archetype';
  } catch {
    return 'archetype';
  }
}

export function storeGrouping(grouping: OpponentGrouping): void {
  try {
    localStorage.setItem(GROUPING_STORAGE_KEY, grouping);
  } catch {
    // Persistence is best-effort only.
  }
}

function groupText(item: MatchupDeckInfo | undefined): string {
  return typeof item?.group === 'string' ? item.group.trim() : '';
}

/** Whether the payload names groups at all; an older tracker's does not. */
export function hasGroups(info: readonly MatchupDeckInfo[] | null | undefined): boolean {
  return Array.isArray(info) && info.some((item) => groupText(item) !== '');
}

/** The exact names one row holds, and what the row shows for them. */
export interface NameGroup {
  key: string;
  label: string;
  /** Most games first, ties by name. */
  names: string[];
  colors: string;
  /** Shared by every name in the group; null when they differ or are unknown. */
  source: string | null;
  /** Pips and name tag: the name's own info for one name, the row's for several. */
  info?: MatchupDeckInfo;
}

/**
 * Each opponent deck name's row. Exact: one row per name. Archetype: one row
 * per `group` (without regard to case), named by the group, or by the name
 * when it is the only one; a name without a group is a group of its own.
 */
export function groupOpponentNames(
  rows: readonly MatchupRow[],
  info: readonly MatchupDeckInfo[] | null | undefined,
  grouping: OpponentGrouping = 'exact',
): Map<string, NameGroup> {
  const infoByName = new Map((Array.isArray(info) ? info : []).map((item) => [item.opponent_deck, item]));
  const games = new Map<string, number>();
  for (const row of rows) {
    if (row.opponent_deck !== null) {
      games.set(row.opponent_deck, (games.get(row.opponent_deck) ?? 0) + row.games);
    }
  }
  const byKey = new Map<string, string[]>();
  for (const name of games.keys()) {
    const key =
      grouping === 'archetype' ? `\u0000group:${(groupText(infoByName.get(name)) || name).toLocaleLowerCase()}` : name;
    const members = byKey.get(key);
    if (members) {
      members.push(name);
    } else {
      byKey.set(key, [name]);
    }
  }
  const byName = new Map<string, NameGroup>();
  for (const [key, members] of byKey) {
    const names = [...members].sort(
      (left, right) => (games.get(right) ?? 0) - (games.get(left) ?? 0) || left.localeCompare(right),
    );
    const first = infoByName.get(names[0]);
    const sources = new Set(names.map((name) => infoByName.get(name)?.source || null));
    const source = sources.size === 1 ? [...sources][0] : null;
    const label = names.length === 1 ? names[0] : groupText(first) || names[0];
    // A multi-color archetype doesn't share its most common variant's identity.
    const colors = names.every((name) => infoByName.get(name)?.colors === first?.colors) ? first?.colors ?? '' : '';
    const group: NameGroup = {
      key,
      label,
      names,
      colors,
      source,
      info: names.length === 1 ? first : { opponent_deck: label, colors, source: source ?? '' },
    };
    for (const name of names) {
      byName.set(name, group);
    }
  }
  return byName;
}

/** Whether a row matches the search: its label or any name in it. "Not named" never does. */
export function matchesSearch(row: { label: string; names: readonly string[]; notNamed?: boolean }, query: string): boolean {
  const text = query.trim().toLocaleLowerCase();
  if (!text) {
    return true;
  }
  if (row.notNamed) {
    return false;
  }
  return [row.label, ...row.names].some((name) => name.toLocaleLowerCase().includes(text));
}

/** Your decks against the given names: the rows as they are for one name, summed per deck for several. */
export function rowsAgainst(rows: readonly MatchupRow[], names: readonly string[]): MatchupRow[] {
  const wanted = new Set(names);
  const byDeck = new Map<string, MatchupRow>();
  for (const row of rows) {
    if (row.opponent_deck === null || !wanted.has(row.opponent_deck)) {
      continue;
    }
    const existing = byDeck.get(row.deck_name);
    if (!existing) {
      byDeck.set(row.deck_name, row);
      continue;
    }
    const wins = existing.wins + row.wins;
    const losses = existing.losses + row.losses;
    byDeck.set(row.deck_name, {
      ...existing,
      games: existing.games + row.games,
      wins,
      losses,
      win_rate: wins + losses ? (100 * wins) / (wins + losses) : null,
      g1_wins: existing.g1_wins + row.g1_wins,
      g1_losses: existing.g1_losses + row.g1_losses,
      later_wins: existing.later_wins + row.later_wins,
      later_losses: existing.later_losses + row.later_losses,
    });
  }
  return [...byDeck.values()];
}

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
  /** The exact opponent deck names the row holds, most games first; [] for
   * "Not named" and colour rows. */
  names: string[];
  /** Whether the row opens its opponent deck's page (`gridRowHref`). */
  opensFocus: boolean;
  notNamed: boolean;
  games: number;
  /** Every one of your decks, columns or not. */
  total: GridCell;
  /** By your deck name, for the column decks only; no entry means no games. */
  cells: Record<string, GridCell>;
}

/**
 * An opponent deck's page: its exact name for one name, the group's name (the
 * label) for several, as the page then asks the tracker for the group's names;
 * with the page's filters.
 */
export function opponentDeckHref(label: string, names: readonly string[], filters: SnapshotFilters, tab?: 'sideboard'): string {
  return names.length > 1
    ? matchupRouteHash(label, { group: true, filters, tab })
    : matchupRouteHash(names[0] ?? label, { filters, tab });
}

/** A grid row's page (`opponentDeckHref`); none for rows that open nothing. */
export function gridRowHref(row: GridRow, filters: SnapshotFilters): string | undefined {
  return row.opensFocus ? opponentDeckHref(row.label, row.names, filters) : undefined;
}

export interface OpponentGridModel {
  /** Your deck names, most games first (one deck's grid: its Bo3 halves). */
  columns: string[];
  rows: GridRow[];
  totalGames: number;
  /** The most games of any named row, for the faced bar ("Not named" would flatten it). */
  maxGames: number;
  /** The columns sort by win rate, not by games (one deck's Bo3 halves). */
  rateColumns?: boolean;
}

/** One deck's grid columns: the Bo3 halves, by Arena's game number. */
export const BO3_GAME_1 = 'Bo3 game 1';
export const BO3_LATER_GAMES = 'Bo3 games 2–3';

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
export function deckColumns(rows: readonly { deck_name: string; games: number }[], maxColumns = Infinity): string[] {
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

export interface DeckGridOptions {
  /** Exact names unless asked; a payload without `group` shows exact names either way. */
  grouping?: OpponentGrouping;
  maxColumns?: number;
  selected?: string[];
}

/** Opponent decks (or their archetypes) down the side, your decks across the top. */
export function buildDeckGrid(
  rows: MatchupRow[] | null | undefined,
  info?: MatchupDeckInfo[] | null,
  { grouping = 'exact', maxColumns = MAX_DECK_COLUMNS, selected }: DeckGridOptions = {},
): OpponentGridModel {
  const usable = usableMatchupRows(rows);
  const available = deckColumns(usable);
  const chosen = selected?.filter((name) => available.includes(name));
  const columns = (chosen?.length ? chosen : available).slice(0, Math.max(0, maxColumns));
  const shown = new Set(columns);
  const groups = groupOpponentNames(usable, info, grouping);
  const byOpponent = new Map<string, GridRow>();
  for (const row of usable) {
    const group = row.opponent_deck === null ? undefined : groups.get(row.opponent_deck);
    const key = group ? group.key : NOT_NAMED_KEY;
    let gridRow = byOpponent.get(key);
    if (!gridRow) {
      const notNamed = group === undefined;
      gridRow = {
        key,
        label: group ? group.label : NOT_NAMED,
        colors: group ? group.colors : '',
        source: group ? group.source : null,
        names: group ? group.names : [],
        opensFocus: !notNamed,
        notNamed,
        games: 0,
        total: emptyCell(),
        cells: {},
      };
      byOpponent.set(key, gridRow);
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

/**
 * One deck's opponent decks (the deck page): the rows of ``buildDeckGrid``
 * with the deck's record as the row total and, when any row holds Bo3 games,
 * the Bo3 game 1 and Bo3 games 2–3 records as its two columns (sorted by
 * win rate). Rows are grouped as the Overview's grid groups them.
 */
export function buildSingleDeckGrid(
  rows: MatchupRow[] | null | undefined,
  info?: MatchupDeckInfo[] | null,
  { grouping = 'exact' }: Pick<DeckGridOptions, 'grouping'> = {},
): OpponentGridModel {
  const usable = usableMatchupRows(rows);
  const base = buildDeckGrid(usable, info, { grouping, maxColumns: 0 });
  const bo3 = usable.some((row) => row.g1_wins + row.g1_losses + row.later_wins + row.later_losses > 0);
  if (!bo3) {
    return base;
  }
  const groups = groupOpponentNames(usable, info, grouping);
  const halves = new Map<string, { g1: GridCell; later: GridCell }>();
  for (const row of usable) {
    const group = row.opponent_deck === null ? undefined : groups.get(row.opponent_deck);
    const key = group ? group.key : NOT_NAMED_KEY;
    let half = halves.get(key);
    if (!half) {
      half = { g1: emptyCell(), later: emptyCell() };
      halves.set(key, half);
    }
    // The Bo3 halves count decided games only (the rows carry no draws for them).
    addTo(half.g1, { games: row.g1_wins + row.g1_losses, wins: row.g1_wins, losses: row.g1_losses });
    addTo(half.later, { games: row.later_wins + row.later_losses, wins: row.later_wins, losses: row.later_losses });
  }
  for (const gridRow of base.rows) {
    const half = halves.get(gridRow.key);
    if (half) {
      gridRow.cells = { [BO3_GAME_1]: half.g1, [BO3_LATER_GAMES]: half.later };
    }
  }
  return { ...base, columns: [BO3_GAME_1, BO3_LATER_GAMES], rateColumns: true };
}

/** Opponent colour combinations down the side, your decks across the top. */
export function buildColorGrid(
  totals: OpponentColorRow[] | null | undefined,
  byDeck?: OpponentColorDeckRow[] | null,
  maxColumns: number = MAX_DECK_COLUMNS,
  selected?: string[],
): OpponentGridModel {
  const totalRows = Array.isArray(totals) ? totals : [];
  const labels = new Set(totalRows.map((total) => total.color_label));
  const deckRows = (Array.isArray(byDeck) ? byDeck : []).filter((row) => labels.has(row.color_label));
  const available = deckColumns(deckRows);
  const chosen = selected?.filter((name) => available.includes(name));
  const columns = (chosen?.length ? chosen : available).slice(0, Math.max(0, maxColumns));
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
      names: [],
      opensFocus: false,
      notNamed: false,
      games: total.games,
      total: asCell(total),
      cells,
    };
  });
  return finish(columns, rows);
}

function sortValue(row: GridRow, key: GridSortKey, rateColumns = false): number | string | null {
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
  if (rateColumns) {
    return cell ? rateOf(cell.wins, cell.losses).rate : null;
  }
  return cell && cell.games > 0 ? cell.games : null;
}

/**
 * Rows in the order asked for. A row with no value for the key (no decided
 * games, no games with that deck) goes last either way, and "Not named"
 * after it; ties go to more games, then the label.
 */
export function sortGridRows(rows: GridRow[], sort: GridSort, rateColumns = false): GridRow[] {
  const sign = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((left, right) => {
    if (left.notNamed !== right.notNamed) {
      return left.notNamed ? 1 : -1;
    }
    const leftValue = sortValue(left, sort.key, rateColumns);
    const rightValue = sortValue(right, sort.key, rateColumns);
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
export function matchupHighlights(
  model: OpponentGridModel,
  minGames: number = HIGHLIGHT_MIN_GAMES,
  includeColors = false,
): {
  mostFaced: GridRow | null;
  best: GridRow | null;
  toughest: GridRow | null;
} {
  const open = model.rows.filter((row) => row.opensFocus || (includeColors && row.colors && !row.notNamed));
  const mostFaced = sortGridRows(open, DEFAULT_SORT)[0] ?? null;
  const qualifying = open.filter((row) => row.total.wins + row.total.losses >= minGames);
  const best = [...qualifying].sort(byRate(1))[0] ?? null;
  const lowest = qualifying.filter((row) => row !== best).sort(byRate(-1))[0] ?? null;
  // Nothing is toughest when it does no worse than the best.
  const rate = (row: GridRow) => rateOf(row.total.wins, row.total.losses).rate;
  const toughest = lowest && best && rate(lowest) !== rate(best) ? lowest : null;
  return { mostFaced, best, toughest };
}
