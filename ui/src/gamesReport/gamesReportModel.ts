/**
 * The games report's view model: everything the PDF shows, worked out from
 * the All Games rows on screen. Pure: no React, no fetching. The rows carry
 * no name of the player; the opponent's name is copied into the model only
 * when names are shown, so with names hidden it is nowhere in it.
 */
import type { AllGamesRow } from '../api';
import { colorComboLabel, normalizeColors } from '../colorCombos';
import { periodText } from '../coach/pdf/model';
import { drawStatusOf, type DrawStatus } from '../drawStatus';
import { shortFormatLabel } from '../format';
import { gamesFileBase } from '../share/fileName';
import { printable, printableName, queueText } from '../share/pdf/text';
import type { ReportThemeName } from '../share/pdf/theme';

/** What the report holds: the All Games page's filters, the period chosen and the cut. */
export interface GamesReportScope {
  deck?: string;
  formatLabel?: string;
  days?: number;
  since?: string;
  until?: string;
  opponentColors?: string;
  /** Your deck's colors, when the page filters by them. */
  deckColors?: string;
  /** "Newest N" when it leaves games out: the report holds the newest `newest` of the period's `of`. */
  cut?: { newest: number; of: number };
}

export interface GamesReportOptions {
  theme: ReportThemeName;
  /** No opponent's name anywhere in the report. */
  hideNames: boolean;
  include: {
    /** Page 1: tiles, the form strip, the breakdowns and draw quality. */
    summary: boolean;
    /** Every game, one row each, newest first. */
    games: boolean;
  };
  /** The file name without `.pdf` (`share/fileName.gamesFileBase`). */
  fileBase: string;
  /** When the report is made; tests pin it. */
  madeAt?: Date;
}

export interface GamesTile {
  label: string;
  value: string;
  extra: string;
  tone?: 'play' | 'draw';
}

export interface BreakdownRow {
  name: string;
  /** WUBRG letters for the pips, '' for none. */
  colors: string;
  games: number;
  /** "12–7". */
  record: string;
  /** "63%", "–" with nothing decided. */
  rate: string;
  /** Wins over decided games, 0 to 1; null with none decided. */
  winShare: number | null;
  /** A row standing for "nothing known" (no colour seen). */
  muted: boolean;
}

export interface Breakdown {
  rows: BreakdownRow[];
  /** "5 other decks · 31 games · 16–13"; null when every row is listed. */
  rest: string | null;
}

export interface DrawQualityCell {
  status: DrawStatus;
  label: string;
  games: number;
  /** The status's share of the games, "12%". */
  share: string;
  record: string;
  rate: string;
  winShare: number | null;
}

export type ResultLetter = 'W' | 'L' | 'D' | '?';

export interface GameLine {
  key: string;
  result: ResultLetter;
  /** "23 Nov 2026". */
  date: string;
  /** "8:10 PM" (this computer's way of writing a time). */
  time: string;
  deck: string;
  deckColors: string;
  /** "Std. BO3 (Ranked)". */
  format: string;
  /** "G2" in a Best-of-3, null otherwise: printed apart so it is never cut off. */
  gameNumber: string | null;
  oppColors: string;
  /** Only when names are shown (the key is absent otherwise). */
  opponent?: string;
  order: 'Play' | 'Draw' | null;
  mulligans: string;
  draws: string;
  drawStatus: DrawStatus;
  /** "17 (42%)", as the page shows it. */
  lands: string;
  turns: string;
  /** "14 min". */
  length: string;
}

export interface GamesReportModel {
  theme: ReportThemeName;
  /** The document's title metadata. */
  title: string;
  fileName: string;
  /** The deck in view, or "All decks". */
  heading: string;
  headingColors: string;
  /** "Last 30 days · Standard · 3 Mar – 1 Apr 2026 · 412 games". */
  subLine: string;
  /** Page 1's warning that its figures are over the newest N only; null without a cut. */
  cutNote: string | null;
  /** The game list's heading and its right-hand line: "Every game" / "412 games · newest first". */
  listHeading: string;
  listRight: string;
  /** Page 1's last line, saying what follows. */
  followLine: string;
  /** "Made 1 Dec 2026 · player not named". */
  madeLine: string;
  footerNote: string;
  namesShown: boolean;
  gameCount: number;
  summary: {
    tiles: GamesTile[];
    /** The newest games' results, oldest first (at most FORM_GAMES). */
    form: ResultLetter[];
    decks: Breakdown;
    formats: Breakdown;
    colors: Breakdown;
    drawQuality: DrawQualityCell[];
    /** "Draws and unfinished games are left out of every win rate." */
    note: string;
  } | null;
  /** The game list, already cut into pages: rows never split. */
  pages: GameLine[][];
  /** The first list page carries the report's title (no summary page before it). */
  listTitled: boolean;
}

/** Rows in each breakdown before the rest are summed in one line. */
export const BREAKDOWN_ROWS = 8;
/** Games in page 1's form strip. */
export const FORM_GAMES = 100;
/** Game rows on a list page: the first under its heading, the others under the running header only. */
export const ROWS_FIRST_PAGE = 48;
export const ROWS_TITLED_PAGE = 43;
export const ROWS_PER_PAGE = 50;

const DAY_YEAR = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** An opponent's name in the list is cut here (the column is narrow). */
const NAME_MAX = 18;
const TIME = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function parsed(value: string | null | undefined): Date | null {
  if (!value) return null;
  // A stored time has no zone: it is local time. "2026-11-23 20:10:00" reads as ISO with a T.
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value.replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? null : date;
}

function count(value: number): string {
  return value.toLocaleString('en-US');
}

function plural(value: number, word: string, many = `${word}s`): string {
  return `${count(value)} ${value === 1 ? word : many}`;
}

interface Tally {
  games: number;
  wins: number;
  losses: number;
  draws: number;
}

function emptyTally(): Tally {
  return { games: 0, wins: 0, losses: 0, draws: 0 };
}

function add(tally: Tally, row: AllGamesRow): void {
  tally.games += 1;
  if (row.outcome === 'win') tally.wins += 1;
  else if (row.outcome === 'loss') tally.losses += 1;
  else if (row.outcome === 'draw') tally.draws += 1;
}

/** Wins over wins and losses: draws and unfinished games are out of every rate. */
export function winShare(tally: Pick<Tally, 'wins' | 'losses'>): number | null {
  const decided = tally.wins + tally.losses;
  return decided ? tally.wins / decided : null;
}

function record(tally: Pick<Tally, 'wins' | 'losses'>): string {
  return `${tally.wins}–${tally.losses}`;
}

/** "58.7%" for the tiles. */
function exactRate(share: number | null): string {
  return share === null ? '–' : `${Math.round(share * 1000) / 10}%`;
}

/** "59%" for the breakdowns. */
function roundRate(share: number | null): string {
  return share === null ? '–' : `${Math.round(share * 100)}%`;
}

export function resultOf(outcome: string | null | undefined): ResultLetter {
  if (outcome === 'win') return 'W';
  if (outcome === 'loss') return 'L';
  if (outcome === 'draw') return 'D';
  return '?';
}

function playOrDraw(value: AllGamesRow['went_first']): 'Play' | 'Draw' | null {
  if (value === null || value === undefined) return null;
  return value ? 'Play' : 'Draw';
}

function time(value: string): number {
  return parsed(value)?.getTime() ?? 0;
}

/** Newest first, whatever order the table was sorted in. */
export function newestFirst(rows: AllGamesRow[]): AllGamesRow[] {
  return rows
    .map((row, index) => ({ row, index, at: time(row.started_at) }))
    .sort((a, b) => b.at - a.at || a.index - b.index)
    .map((item) => item.row);
}

function spanOf(rows: AllGamesRow[]): { first: string | null; last: string | null } {
  let first: string | null = null;
  let last: string | null = null;
  let firstAt = Infinity;
  let lastAt = -Infinity;
  for (const row of rows) {
    const at = time(row.started_at);
    if (!at) continue;
    if (at < firstAt) [firstAt, first] = [at, row.started_at];
    if (at > lastAt) [lastAt, last] = [at, row.started_at];
  }
  return { first, last };
}

/** The newest game's start, for the file name. */
export function newestStart(rows: AllGamesRow[]): string | null {
  return spanOf(rows).last;
}

function deckTitleOf(scope: GamesReportScope): string {
  return scope.deck ? printableName(scope.deck, 'Unknown deck') : 'All decks';
}

/** The view's filters in words, then the span of its games: "Last 30 days · Standard · vs Dimir · 3 Mar – 1 Apr 2026". */
function scopeParts(rows: AllGamesRow[], scope: GamesReportScope): string[] {
  const parts: string[] = [];
  const ranged = Boolean(scope.since || scope.until);
  if (ranged) {
    if (scope.since && scope.until) parts.push(periodText(scope.since, scope.until));
    else if (scope.since) parts.push(`From ${periodText(scope.since, scope.since)}`);
    else if (scope.until) parts.push(`Until ${periodText(scope.until, scope.until)}`);
  } else if (scope.days && scope.days > 0) {
    parts.push(scope.days === 1 ? 'Today' : `Last ${scope.days} days`);
  }
  if (scope.formatLabel) {
    const format = printable(scope.formatLabel);
    if (format) parts.push(format);
  }
  if (scope.deckColors) {
    const colors = colorComboLabel(scope.deckColors);
    if (colors) parts.push(`${colors} decks`);
  }
  if (scope.opponentColors) {
    const colors = colorComboLabel(scope.opponentColors);
    if (colors) parts.push(`vs ${colors}`);
  }
  if (scope.cut) parts.push(`newest ${count(scope.cut.newest)} of ${count(scope.cut.of)}`);
  if (!ranged && rows.length) {
    const { first, last } = spanOf(rows);
    const span = periodText(first, last);
    if (span) parts.push(span);
  }
  return parts;
}

/**
 * The dialog's line: "412 games in view: All decks · Last 30 days · Standard ·
 * 3 Mar – 1 Apr 2026" while the report is what the table shows (`inView`), and
 * without "in view" once the dialog's period or cut makes it something else
 * ("50 games: All decks · Last 30 days · newest 50 of 108 · 3 Nov – 1 Dec 2026").
 */
export function scopeLine(rows: AllGamesRow[], scope: GamesReportScope, inView = true): string {
  if (!rows.length) {
    return inView ? 'No games in view. Change the filters to choose some.' : `No games: ${[deckTitleOf(scope), ...scopeParts(rows, scope)].join(' · ')}.`;
  }
  return `${plural(rows.length, 'game')}${inView ? ' in view' : ''}: ${[deckTitleOf(scope), ...scopeParts(rows, scope)].join(' · ')}`;
}

/** The newest `newest` rows (all of them for null), newest first, and the cut to name when it leaves games out. */
export function cutNewest(rows: AllGamesRow[], newest: number | null): { rows: AllGamesRow[]; cut?: { newest: number; of: number } } {
  if (!newest || rows.length <= newest) return { rows };
  return { rows: newestFirst(rows).slice(0, newest), cut: { newest, of: rows.length } };
}

/** The pages the game list takes, for the dialog's "about N pages". */
export function listPageCount(games: number, titled: boolean): number {
  if (!games) return 0;
  const first = titled ? ROWS_TITLED_PAGE : ROWS_FIRST_PAGE;
  return games <= first ? 1 : 1 + Math.ceil((games - first) / ROWS_PER_PAGE);
}

function landsText(row: AllGamesRow): string {
  if (row.lands_seen === null || row.lands_seen === undefined) return '–';
  return row.land_seen_pct === null || row.land_seen_pct === undefined
    ? String(row.lands_seen)
    : `${row.lands_seen} (${Math.ceil(row.land_seen_pct)}%)`;
}

const DRAW_WORDS: Record<DrawStatus, string> = { flood: 'Flood', screw: 'Mana screw', streak: 'Land streak', normal: 'Normal' };
/** drawStatus.ts's order: Flood, Mana Screw, Land streak, Normal. */
const DRAW_ORDER: DrawStatus[] = ['flood', 'screw', 'streak', 'normal'];


function gameLine(row: AllGamesRow, namesShown: boolean): GameLine {
  const at = parsed(row.started_at);
  const line: GameLine = {
    key: row.game_id,
    result: resultOf(row.outcome),
    // "1 Sep 2026": three letters a month, so every date fits its column.
    date: at ? `${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}` : '–',
    time: at ? TIME.format(at) : '',
    deck: printableName(row.deck_name, 'Unknown deck'),
    deckColors: normalizeColors(row.deck_colors),
    format: printable(shortFormatLabel(row.format_label)) || '–',
    gameNumber: row.best_of === 3 && row.game_number ? `G${row.game_number}` : null,
    oppColors: normalizeColors(row.opp_colors),
    order: playOrDraw(row.went_first),
    mulligans: row.mulligans === null || row.mulligans === undefined ? '–' : String(row.mulligans),
    draws: DRAW_WORDS[drawStatusOf(row)],
    drawStatus: drawStatusOf(row),
    lands: landsText(row),
    turns: row.total_turns ? String(row.total_turns) : '–',
    length: row.duration_seconds === null || row.duration_seconds === undefined ? '–' : `${Math.round(row.duration_seconds / 60)} min`,
  };
  if (namesShown) {
    const name = printableName(row.opponent_name, '–');
    line.opponent = name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1).trimEnd()}…` : name;
  }
  return line;
}

interface Group extends Tally {
  name: string;
  colors: string;
  muted: boolean;
  /** Newest game, to order ties. */
  latest: number;
}

function breakdown(rows: AllGamesRow[], keyOf: (row: AllGamesRow) => { key: string; name: string; colors: string; muted?: boolean }, restWord: string): Breakdown {
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const { key, name, colors, muted = false } = keyOf(row);
    let group = groups.get(key);
    if (!group) {
      group = { ...emptyTally(), name, colors, muted, latest: 0 };
      groups.set(key, group);
    }
    add(group, row);
    group.latest = Math.max(group.latest, time(row.started_at));
  }
  const sorted = [...groups.values()].sort((a, b) => b.games - a.games || b.latest - a.latest || a.name.localeCompare(b.name));
  const shown = sorted.slice(0, BREAKDOWN_ROWS);
  const others = sorted.slice(BREAKDOWN_ROWS);
  let rest: string | null = null;
  if (others.length) {
    const sum = emptyTally();
    for (const group of others) {
      sum.games += group.games;
      sum.wins += group.wins;
      sum.losses += group.losses;
    }
    rest = `${others.length} other ${others.length === 1 ? restWord : `${restWord}s`} · ${plural(sum.games, 'game')} · ${record(sum)}`;
  }
  return {
    rows: shown.map((group) => {
      const share = winShare(group);
      return { name: group.name, colors: group.colors, games: group.games, record: record(group), rate: roundRate(share), winShare: share, muted: group.muted };
    }),
    rest,
  };
}

function tilesOf(rows: AllGamesRow[]): GamesTile[] {
  const all = emptyTally();
  const play = emptyTally();
  const draw = emptyTally();
  let turns = 0;
  let turnGames = 0;
  let seconds = 0;
  let timedGames = 0;
  for (const row of rows) {
    add(all, row);
    const order = playOrDraw(row.went_first);
    if (order === 'Play') add(play, row);
    else if (order === 'Draw') add(draw, row);
    if (row.total_turns) {
      turns += row.total_turns;
      turnGames += 1;
    }
    if (row.duration_seconds !== null && row.duration_seconds !== undefined) {
      seconds += row.duration_seconds;
      timedGames += 1;
    }
  }
  const unfinished = all.games - all.wins - all.losses - all.draws;
  const decided = all.wins + all.losses;
  const side = (label: string, tally: Tally, tone: 'play' | 'draw'): GamesTile => ({
    label,
    value: tally.games ? record(tally) : '–',
    extra: tally.wins + tally.losses ? `${exactRate(winShare(tally))} · ${plural(tally.games, 'game')}` : 'No games',
    tone,
  });
  const averageTurns = turnGames ? Math.round((turns / turnGames) * 10) / 10 : null;
  const averageMinutes = timedGames ? Math.round(seconds / timedGames / 60) : null;
  return [
    { label: 'Games', value: all.games.toLocaleString('en-US'), extra: unfinished ? `${unfinished.toLocaleString('en-US')} unfinished` : 'All finished' },
    { label: 'Record', value: record(all), extra: all.draws ? `and ${plural(all.draws, 'draw')}` : 'Wins–losses' },
    { label: 'Win rate', value: exactRate(winShare(all)), extra: decided ? `of ${plural(decided, 'decided game')}` : 'No game decided' },
    side('On the play', play, 'play'),
    side('On the draw', draw, 'draw'),
    averageTurns !== null
      ? { label: 'Game length', value: `${averageTurns}`, extra: averageMinutes !== null ? `turns · ${averageMinutes} min a game` : 'turns on average' }
      : { label: 'Game length', value: averageMinutes !== null ? `${averageMinutes} min` : '–', extra: 'a game on average' },
  ];
}

function drawQualityOf(rows: AllGamesRow[]): DrawQualityCell[] {
  const tallies = new Map<DrawStatus, Tally>(DRAW_ORDER.map((status) => [status, emptyTally()]));
  for (const row of rows) add(tallies.get(drawStatusOf(row))!, row);
  return DRAW_ORDER.map((status) => {
    const tally = tallies.get(status)!;
    const share = winShare(tally);
    return {
      status,
      label: DRAW_WORDS[status],
      games: tally.games,
      share: rows.length ? `${Math.round((tally.games / rows.length) * 100)}%` : '0%',
      record: record(tally),
      rate: roundRate(share),
      winShare: share,
    };
  });
}

function paginate(lines: GameLine[], titled: boolean): GameLine[][] {
  const pages: GameLine[][] = [];
  let at = 0;
  let size = titled ? ROWS_TITLED_PAGE : ROWS_FIRST_PAGE;
  while (at < lines.length) {
    pages.push(lines.slice(at, at + size));
    at += size;
    size = ROWS_PER_PAGE;
  }
  return pages;
}

/** The report's model: page 1 from every row, then every game newest first. */
export function gamesReportModel(rows: AllGamesRow[], scope: GamesReportScope, options: GamesReportOptions): GamesReportModel {
  const namesShown = !options.hideNames;
  const heading = deckTitleOf(scope);
  const ordered = newestFirst(rows);
  const deckColors = scope.deck ? normalizeColors(ordered.find((row) => row.deck_colors)?.deck_colors) : '';
  let summary: GamesReportModel['summary'] = null;
  if (options.include.summary && rows.length) {
    summary = {
      tiles: tilesOf(rows),
      form: ordered.slice(0, FORM_GAMES).reverse().map((row) => resultOf(row.outcome)),
      decks: breakdown(
        rows,
        (row) => ({ key: row.deck_name, name: printableName(row.deck_name, 'Unknown deck'), colors: normalizeColors(row.deck_colors) }),
        'deck',
      ),
      formats: breakdown(
        rows,
        (row) => ({ key: row.format_label, name: printable(queueText(row.format_label)) || 'Unknown format', colors: '' }),
        'format',
      ),
      colors: breakdown(
        rows,
        (row) => {
          const colors = normalizeColors(row.opp_colors);
          return colors
            ? { key: colors, name: colorComboLabel(colors) ?? colors, colors }
            : { key: '', name: 'No color seen', colors: '', muted: true };
        },
        'combination',
      ),
      drawQuality: drawQualityOf(rows),
      note: 'Draws and unfinished games are left out of every win rate.',
    };
  }
  const titled = !summary;
  const lines = options.include.games ? ordered.map((row) => gameLine(row, namesShown)) : [];
  const made = DAY_YEAR.format(options.madeAt ?? new Date());
  const cut = scope.cut;
  return {
    theme: options.theme,
    title: `Games Report – ${heading}`,
    fileName: `${options.fileBase}.pdf`,
    heading,
    headingColors: deckColors,
    subLine: [...scopeParts(rows, scope), plural(rows.length, 'game')].join(' · '),
    cutNote: cut
      ? `Every figure on this page is over the newest ${count(cut.newest)} of the ${count(cut.of)} games in this period, not all of them.`
      : null,
    listHeading: cut ? `Newest ${count(cut.newest)} games` : 'Every game',
    listRight: cut ? `${count(cut.newest)} of ${count(cut.of)} games · newest first` : `${plural(rows.length, 'game')} · newest first`,
    followLine: cut
      ? `The newest ${count(cut.newest)} games follow, newest first.`
      : `Every game follows, newest first: ${plural(rows.length, 'row')}.`,
    madeLine: `Made ${made} · player not named`,
    footerNote: `${namesShown ? "Opponents' names shown" : "Opponents' names hidden"} · Game times are local time`,
    namesShown,
    gameCount: rows.length,
    summary,
    pages: paginate(lines, titled),
    listTitled: titled,
  };
}

/** The file name base for the rows in view. */
export function gamesReportFileBase(rows: AllGamesRow[], scope: GamesReportScope): string {
  return gamesFileBase({ deck: scope.deck ?? null, newest: newestStart(rows) });
}

