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
import { rollUpMatches, unionColors, type MatchRollupRow } from '../matchRollup';
import { matchOutcome, matchScore } from '../matchResult';
import { gamesFileBase } from '../share/fileName';
import { printable, printableName, queueText } from '../share/pdf/text';
import type { ReportPalette, ReportThemeName } from '../share/pdf/theme';

/** Which results a report holds: every game, or wins or losses alone. */
export type GamesResult = 'both' | 'win' | 'loss';

/**
 * What the report holds: the All Games page's filters, then the games the
 * dialog chose, one way or the other: a period (`days`, or `since`/`until`;
 * none of them is all time) or the newest N games of all time (`cut`, set
 * only when it leaves games out). `result` is set for wins or losses alone.
 */
export interface GamesReportScope {
  deck?: string;
  formatLabel?: string;
  days?: number;
  since?: string;
  until?: string;
  opponentColors?: string;
  /** Your deck's colors, when the page filters by them. */
  deckColors?: string;
  /** Wins or losses only (applied before the newest-N cut); absent for both. */
  result?: 'win' | 'loss';
  /** "Newest N" when it leaves games out: the newest `newest` of the `of` games of all time that match. */
  cut?: { newest: number; of: number };
  /**
   * Games picked by hand (the Review page's or All Games' selection): how
   * many. The report then says "4 selected games" where it names a period;
   * absent, nothing changes.
   */
  picked?: number;
}

export interface GamesReportOptions {
  theme: ReportThemeName;
  /** Wins in blue with `colorblind`; left out, standard. */
  palette?: ReportPalette;
  /** No opponent's name anywhere in the report. */
  hideNames: boolean;
  include: {
    /** Page 1: tiles, the form strip, the breakdowns and draw quality. */
    summary: boolean;
    /** Every game, one row each, newest first; a Best-of-3 match's games together under its line. */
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
  /** Wins over decided games, 0 to 1; null with none decided (and always in a wins- or losses-only report). */
  winShare: number | null;
  /** The row's games over the report's games, 0 to 1 (what a wins- or losses-only report draws). */
  share: number;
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
  /** The status's games over the report's games, 0 to 1. */
  portion: number;
  /** The cell's bottom line: "3–1 · 75% won", or "12% of losses" in a one-sided report. */
  detail: string;
}

export type ResultLetter = 'W' | 'L' | 'D' | '?';

export interface GameLine {
  kind: 'game';
  key: string;
  /** A game of a Best-of-3 match, drawn under its match line (which says the date, deck, format and opponent). */
  inMatch: boolean;
  /** In a match: the game's time, or its day when it is not the match line's ("24 Nov"); '' otherwise. */
  when: string;
  /** The last game under its match line (the group ends there). */
  lastInMatch: boolean;
  /** Every line of one Bo1 game or one match shares a shade, every other one shaded. */
  shade: boolean;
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

/**
 * The line over the games of one Best-of-3 match: what its games share, and
 * the match's result by the one rule (`matchResult.matchOutcome`), over the
 * whole match even when only some of its games are in the report.
 */
export interface MatchLine {
  kind: 'match';
  key: string;
  /** The match's result; '?' while it has none (a level game score). */
  result: ResultLetter;
  /** The match's first game in the report. */
  date: string;
  time: string;
  deck: string;
  deckColors: string;
  format: string;
  /** Every colour its games in the report showed. */
  oppColors: string;
  /** Only when names are shown (the key is absent otherwise). */
  opponent?: string;
  /** "Won 2–1", "Lost 0–2", "Lost · game score 1–0, ended early", "Game score 1–1". */
  outcome: string;
  /** "2 of 3 games shown" when some of the match's games are not in the report; null when all are. */
  shown: string | null;
  shade: boolean;
}

export type ListLine = GameLine | MatchLine;

/** Page 1's Best-of-3 match record, counting a match once. */
export interface MatchRecord {
  /** "Best-of-3 matches: 8–4 in 12". */
  text: string;
  /** "67% won · 2 left out: not every game of them is in this report"; '' with nothing to add. */
  detail: string;
}

export interface GamesReportModel {
  theme: ReportThemeName;
  palette: ReportPalette;
  /** The document's title metadata. */
  title: string;
  fileName: string;
  /** The deck in view, else "Your games" ("Your wins", "Your losses"). */
  heading: string;
  headingColors: string;
  /** "All decks · Last 30 days · Standard · 3 Mar – 1 Apr 2026 · 412 games". */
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
    /**
     * Wins or losses alone: no record, win rate or form strip (every game
     * would read the same), and the breakdowns show each row's share of the
     * games instead. Null for both.
     */
    side: 'win' | 'loss' | null;
    tiles: GamesTile[];
    /** The newest games' results, oldest first (at most FORM_GAMES); empty in a one-sided report. */
    form: ResultLetter[];
    decks: Breakdown;
    formats: Breakdown;
    colors: Breakdown;
    drawQuality: DrawQualityCell[];
    /** "Draws and unfinished games are left out of every win rate.", or what a one-sided report shows instead. */
    note: string;
    /** The Best-of-3 matches' record; null without Bo3 games and in a wins- or losses-only report. */
    matches: MatchRecord | null;
  } | null;
  /** The game list, already cut into pages: rows never split, and a match's line and games share a page. */
  pages: ListLine[][];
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
/** An opponent's name in the list is cut here: the column is narrow, and a name has no space to break at. */
const NAME_MAX = 15;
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

/** What one game of the report is called: a game, a win or a loss. */
function nounOf(result: GamesReportScope['result'] | null): { one: string; many: string } {
  if (result === 'win') return { one: 'win', many: 'wins' };
  if (result === 'loss') return { one: 'loss', many: 'losses' };
  return { one: 'game', many: 'games' };
}

function counted(value: number, result: GamesReportScope['result'] | null): string {
  const noun = nounOf(result);
  return plural(value, noun.one, noun.many);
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

export function playOrDraw(value: AllGamesRow['went_first']): 'Play' | 'Draw' | null {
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

/** The PDF's heading: the deck in view, else the games it holds ("Your losses"), never "All decks" as a title. */
function headingOf(scope: GamesReportScope): string {
  if (scope.deck) return printableName(scope.deck, 'Unknown deck');
  if (scope.picked) return 'Selected games';
  return `Your ${nounOf(scope.result).many}`;
}

/**
 * The games chosen and the view's filters in words, then the span of its
 * games: "Last 30 days · wins only · Standard · vs Dimir · 3 Mar – 1 Apr 2026",
 * "Newest 25 losses · 12 Sep – 1 Dec 2026".
 */
function scopeParts(rows: AllGamesRow[], scope: GamesReportScope): string[] {
  const parts: string[] = [];
  const ranged = !scope.picked && !scope.cut && Boolean(scope.since || scope.until);
  if (scope.picked) {
    parts.push(plural(scope.picked, 'selected game'));
  } else if (scope.cut) {
    parts.push(`Newest ${count(scope.cut.newest)} ${nounOf(scope.result).many}`);
  } else if (ranged) {
    if (scope.since && scope.until) parts.push(periodText(scope.since, scope.until));
    else if (scope.since) parts.push(`From ${periodText(scope.since, scope.since)}`);
    else if (scope.until) parts.push(`Until ${periodText(scope.until, scope.until)}`);
  } else if (scope.days && scope.days > 0) {
    parts.push(scope.days === 1 ? 'Today' : `Last ${scope.days} days`);
  } else {
    parts.push('All time');
  }
  if (!scope.picked && !scope.cut && scope.result) parts.push(`${nounOf(scope.result).many} only`);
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
 * without "in view" once the dialog's choices make it something else
 * ("25 games: All decks · Newest 25 losses · 12 Sep – 1 Dec 2026",
 * "9 games: All decks · Last 30 days · wins only · 3 Nov – 1 Dec 2026").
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

/** Wins or losses alone (every row for both): draws and unfinished games are in neither. */
export function rowsWithResult(rows: AllGamesRow[], result: GamesResult): AllGamesRow[] {
  return result === 'both' ? rows : rows.filter((row) => row.outcome === result);
}

/**
 * The report's games: the result filter first, then the newest `newest`
 * (none for a period), so "Newest 25" with Losses is the last 25 losses.
 */
export function selectGames(rows: AllGamesRow[], result: GamesResult, newest: number | null): { rows: AllGamesRow[]; cut?: { newest: number; of: number } } {
  return cutNewest(rowsWithResult(rows, result), newest);
}

/**
 * The list's blocks, newest first: a Bo1 game alone, or a Best-of-3 match
 * with its games in the report under it (`matchRollup.rollUpMatches`, the
 * All Games rollup: a match sits where its newest game in the report is, its
 * games in playing order).
 */
function listBlocks(rows: AllGamesRow[]): MatchRollupRow<AllGamesRow>[] {
  return rollUpMatches(newestFirst(rows), (games) => ({ opp_colors: unionColors(games.map((game) => game.opp_colors)) }));
}

/**
 * The rows' game ids in the list's order: newest first, a Best-of-3 match's
 * games together where its newest game is, in game order. Each game's own
 * pages follow in this order, so they read in the order the list does.
 */
export function listGameOrder(rows: AllGamesRow[]): string[] {
  return listBlocks(rows).flatMap((block) => (block.sub_games ? block.sub_games.map((game) => game.game_id) : [block.game_id]));
}

/** A block's lines: a game is one, a match its line and a line a game. */
function blockSize(block: MatchRollupRow<AllGamesRow>): number {
  return block.sub_games ? 1 + block.sub_games.length : 1;
}

/** Whether the rows hold a game of a Best-of-3 match (the list then groups them). */
export function holdsMatches(rows: AllGamesRow[]): boolean {
  return listBlocks(rows).some((block) => block.sub_games);
}

/**
 * Cuts blocks of lines into pages: a block that does not fit what is left
 * of a page starts the next one, so a match line is never left at a page's
 * foot without its games. Gives each page's blocks.
 */
function cutPages<T>(blocks: T[], sizeOf: (block: T) => number, titled: boolean): T[][] {
  const pages: T[][] = [];
  let room = 0;
  let size = titled ? ROWS_TITLED_PAGE : ROWS_FIRST_PAGE;
  for (const block of blocks) {
    const lines = sizeOf(block);
    if (!pages.length || lines > room) {
      if (pages.length) size = ROWS_PER_PAGE;
      pages.push([]);
      room = size;
    }
    pages[pages.length - 1].push(block);
    room -= lines;
  }
  return pages;
}

/** The pages the game list takes, for the dialog's "N pages": the same cut the report makes. */
export function listPageCount(rows: AllGamesRow[], titled: boolean): number {
  return cutPages(listBlocks(rows), blockSize, titled).length;
}

function landsText(row: AllGamesRow): string {
  if (row.lands_seen === null || row.lands_seen === undefined) return '–';
  return row.land_seen_pct === null || row.land_seen_pct === undefined
    ? String(row.lands_seen)
    : `${row.lands_seen} (${Math.ceil(row.land_seen_pct)}%)`;
}

export const DRAW_WORDS: Record<DrawStatus, string> = { flood: 'Flood', screw: 'Mana screw', streak: 'Land streak', normal: 'Normal' };
/** drawStatus.ts's order: Flood, Mana Screw, Land streak, Normal. */
const DRAW_ORDER: DrawStatus[] = ['flood', 'screw', 'streak', 'normal'];


function dayText(at: Date | null): string {
  // "1 Sep 2026": three letters a month, so every date fits its column.
  return at ? `${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}` : '–';
}

function opponentText(row: AllGamesRow): string {
  const name = printableName(row.opponent_name, '–');
  return name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1).trimEnd()}…` : name;
}

function gameLine(row: AllGamesRow, namesShown: boolean, shade: boolean, matchDay?: string, lastInMatch = false): GameLine {
  const at = parsed(row.started_at);
  const inMatch = matchDay !== undefined;
  const date = dayText(at);
  const line: GameLine = {
    kind: 'game',
    key: row.game_id,
    inMatch,
    when: !inMatch ? '' : at && date !== matchDay ? `${at.getDate()} ${MONTHS[at.getMonth()]}` : at ? TIME.format(at) : '',
    lastInMatch: inMatch && lastInMatch,
    shade,
    result: resultOf(row.outcome),
    date,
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
  if (namesShown) line.opponent = opponentText(row);
  return line;
}

/** The games a match has recorded: its decided games, or more when a game number in the report says so (a draw). */
function matchGameCount(games: AllGamesRow[]): number {
  const first = games[0];
  const decided = (first?.match_wins ?? 0) + (first?.match_losses ?? 0);
  return Math.max(decided, games.length, ...games.map((game) => game.game_number ?? 0));
}

const MATCH_WORDS: Record<string, string> = { win: 'Won', loss: 'Lost', draw: 'Drawn' };

/**
 * A match's result in words, by the dashboard's rule: the stored result
 * first, else the side with more game wins ("Won 2–1", "Lost 0–2"); a stored
 * result the game score does not show ended early ("Lost · game score 1–0,
 * ended early"); a level score with no result is the score alone.
 */
export function matchResultText(row: AllGamesRow): string {
  const { score, note } = matchScore(row);
  const outcome = matchOutcome(row, null);
  if (!outcome || !MATCH_WORDS[outcome]) return `Game score ${score}`;
  return note ? `${MATCH_WORDS[outcome]} · game score ${score}, ended early` : `${MATCH_WORDS[outcome]} ${score}`;
}

function matchLine(block: MatchRollupRow<AllGamesRow>, namesShown: boolean, shade: boolean): MatchLine {
  const games = block.sub_games ?? [];
  const first = games[0] ?? block;
  const at = parsed(first.started_at);
  const total = matchGameCount(games);
  const line: MatchLine = {
    kind: 'match',
    key: `match-${block.match_id ?? first.game_id}`,
    result: resultOf(matchOutcome(first, null)),
    date: dayText(at),
    time: at ? TIME.format(at) : '',
    deck: printableName(first.deck_name, 'Unknown deck'),
    deckColors: normalizeColors(first.deck_colors),
    format: printable(shortFormatLabel(first.format_label)) || '–',
    oppColors: normalizeColors(block.opp_colors),
    outcome: matchResultText(first),
    shown: games.length < total ? `${games.length} of ${total} games shown` : null,
    shade,
  };
  if (namesShown) line.opponent = opponentText(first);
  return line;
}

/** A block's lines: the game alone, or the match line and its games under it. */
function blockLines(block: MatchRollupRow<AllGamesRow>, namesShown: boolean, shade: boolean): ListLine[] {
  if (!block.sub_games) return [gameLine(block, namesShown, shade)];
  const head = matchLine(block, namesShown, shade);
  const games = block.sub_games;
  return [head, ...games.map((game, index) => gameLine(game, namesShown, shade, head.date, index === games.length - 1))];
}

/**
 * Page 1's Best-of-3 record over the matches whose every recorded game is in
 * the report, a match counted once by the one rule; null without one.
 */
function matchRecordOf(blocks: MatchRollupRow<AllGamesRow>[]): MatchRecord | null {
  const matches = blocks.filter((block) => block.sub_games?.length);
  if (!matches.length) return null;
  let wins = 0;
  let losses = 0;
  let draws = 0;
  let open = 0;
  let whole = 0;
  for (const block of matches) {
    const games = block.sub_games!;
    if (games.length < matchGameCount(games)) continue;
    whole += 1;
    const outcome = matchOutcome(games[0], null);
    if (outcome === 'win') wins += 1;
    else if (outcome === 'loss') losses += 1;
    else if (outcome === 'draw') draws += 1;
    else open += 1;
  }
  const left = matches.length - whole;
  const details: string[] = [];
  if (wins + losses) details.push(`${roundRate(winShare({ wins, losses }))} won`);
  if (draws) details.push(`${count(draws)} drawn`);
  if (open) details.push(`${count(open)} not decided`);
  if (left) {
    details.push(
      whole
        ? `${plural(left, 'match', 'matches')} left out: not every game of ${left === 1 ? 'it' : 'them'} is in this report`
        : `${plural(left, 'match', 'matches')} only in part`,
    );
  }
  return {
    text: whole ? `Best-of-3 matches: ${wins}–${losses} in ${count(whole)}` : 'Best-of-3 matches: no whole match in this report',
    detail: details.join(' · '),
  };
}

interface Group extends Tally {
  name: string;
  colors: string;
  muted: boolean;
  /** Newest game, to order ties. */
  latest: number;
}

function breakdown(
  rows: AllGamesRow[],
  keyOf: (row: AllGamesRow) => { key: string; name: string; colors: string; muted?: boolean },
  restWord: string,
  side: 'win' | 'loss' | null,
): Breakdown {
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
    const otherText = `${others.length} other ${others.length === 1 ? restWord : `${restWord}s`}`;
    rest = side
      ? `${otherText} · ${counted(sum.games, side)} · ${roundRate(rows.length ? sum.games / rows.length : null)}`
      : `${otherText} · ${plural(sum.games, 'game')} · ${record(sum)}`;
  }
  return {
    rows: shown.map((group) => {
      const portion = rows.length ? group.games / rows.length : 0;
      if (side) {
        // One side only: a record would read 9–0, a win rate 100%; the row's share of the games says something.
        return { name: group.name, colors: group.colors, games: group.games, record: '', rate: roundRate(portion), winShare: null, share: portion, muted: group.muted };
      }
      const share = winShare(group);
      return { name: group.name, colors: group.colors, games: group.games, record: record(group), rate: roundRate(share), winShare: share, share: portion, muted: group.muted };
    }),
    rest,
  };
}

/** A one-sided report's tiles: how many, how many on the play and on the draw, after a mulligan, and game length. */
function sideTilesOf(rows: AllGamesRow[], side: 'win' | 'loss'): GamesTile[] {
  let play = 0;
  let draw = 0;
  let mulliganed = 0;
  let mulliganKnown = 0;
  for (const row of rows) {
    const order = playOrDraw(row.went_first);
    if (order === 'Play') play += 1;
    else if (order === 'Draw') draw += 1;
    if (row.mulligans !== null && row.mulligans !== undefined) {
      mulliganKnown += 1;
      if (row.mulligans > 0) mulliganed += 1;
    }
  }
  const known = play + draw;
  const of = (part: number, whole: number) => `${roundRate(whole ? part / whole : null)} of ${counted(whole, side)}`;
  const orderTile = (label: string, games: number, tone: 'play' | 'draw'): GamesTile => ({
    label,
    value: known ? count(games) : '–',
    extra: known ? of(games, known) : 'Turn order not known',
    tone,
  });
  return [
    { label: 'Games', value: count(rows.length), extra: side === 'win' ? 'Wins only' : 'Losses only' },
    orderTile('On the play', play, 'play'),
    orderTile('On the draw', draw, 'draw'),
    {
      label: 'Mulliganed',
      value: mulliganKnown ? count(mulliganed) : '–',
      extra: mulliganKnown ? of(mulliganed, mulliganKnown) : 'Not recorded',
    },
    lengthTile(rows),
  ];
}

function lengthTile(rows: AllGamesRow[]): GamesTile {
  let turns = 0;
  let turnGames = 0;
  let seconds = 0;
  let timedGames = 0;
  for (const row of rows) {
    if (row.total_turns) {
      turns += row.total_turns;
      turnGames += 1;
    }
    if (row.duration_seconds !== null && row.duration_seconds !== undefined) {
      seconds += row.duration_seconds;
      timedGames += 1;
    }
  }
  const averageTurns = turnGames ? Math.round((turns / turnGames) * 10) / 10 : null;
  const averageMinutes = timedGames ? Math.round(seconds / timedGames / 60) : null;
  return averageTurns !== null
    ? { label: 'Game length', value: `${averageTurns}`, extra: averageMinutes !== null ? `turns · ${averageMinutes} min a game` : 'turns on average' }
    : { label: 'Game length', value: averageMinutes !== null ? `${averageMinutes} min` : '–', extra: 'a game on average' };
}

function tilesOf(rows: AllGamesRow[]): GamesTile[] {
  const all = emptyTally();
  const play = emptyTally();
  const draw = emptyTally();
  for (const row of rows) {
    add(all, row);
    const order = playOrDraw(row.went_first);
    if (order === 'Play') add(play, row);
    else if (order === 'Draw') add(draw, row);
  }
  const unfinished = all.games - all.wins - all.losses - all.draws;
  const decided = all.wins + all.losses;
  const side = (label: string, tally: Tally, tone: 'play' | 'draw'): GamesTile => ({
    label,
    value: tally.games ? record(tally) : '–',
    extra: tally.wins + tally.losses ? `${exactRate(winShare(tally))} · ${plural(tally.games, 'game')}` : 'No games',
    tone,
  });
  return [
    { label: 'Games', value: all.games.toLocaleString('en-US'), extra: unfinished ? `${unfinished.toLocaleString('en-US')} unfinished` : 'All finished' },
    { label: 'Record', value: record(all), extra: all.draws ? `and ${plural(all.draws, 'draw')}` : 'Wins–losses' },
    { label: 'Win rate', value: exactRate(winShare(all)), extra: decided ? `of ${plural(decided, 'decided game')}` : 'No game decided' },
    side('On the play', play, 'play'),
    side('On the draw', draw, 'draw'),
    lengthTile(rows),
  ];
}

function drawQualityOf(rows: AllGamesRow[], side: 'win' | 'loss' | null): DrawQualityCell[] {
  const tallies = new Map<DrawStatus, Tally>(DRAW_ORDER.map((status) => [status, emptyTally()]));
  for (const row of rows) add(tallies.get(drawStatusOf(row))!, row);
  return DRAW_ORDER.map((status) => {
    const tally = tallies.get(status)!;
    const portion = rows.length ? tally.games / rows.length : 0;
    const shareText = `${Math.round(portion * 100)}%`;
    if (side) {
      return {
        status,
        label: DRAW_WORDS[status],
        games: tally.games,
        share: shareText,
        record: '',
        rate: '',
        winShare: null,
        portion,
        detail: `${shareText} of ${nounOf(side).many}`,
      };
    }
    const share = winShare(tally);
    return {
      status,
      label: DRAW_WORDS[status],
      games: tally.games,
      share: shareText,
      record: record(tally),
      rate: roundRate(share),
      winShare: share,
      portion,
      detail: share === null ? record(tally) : `${record(tally)} · ${roundRate(share)} won`,
    };
  });
}

/** The report's model: page 1 from every row, then every game newest first. */
export function gamesReportModel(rows: AllGamesRow[], scope: GamesReportScope, options: GamesReportOptions): GamesReportModel {
  const namesShown = !options.hideNames;
  const heading = headingOf(scope);
  const side = scope.result ?? null;
  const noun = nounOf(side);
  const ordered = newestFirst(rows);
  const blocks = listBlocks(rows);
  const grouped = blocks.some((block) => block.sub_games);
  const deckColors = scope.deck ? normalizeColors(ordered.find((row) => row.deck_colors)?.deck_colors) : '';
  let summary: GamesReportModel['summary'] = null;
  if (options.include.summary && rows.length) {
    summary = {
      side,
      tiles: side ? sideTilesOf(rows, side) : tilesOf(rows),
      form: side ? [] : ordered.slice(0, FORM_GAMES).reverse().map((row) => resultOf(row.outcome)),
      decks: breakdown(
        rows,
        (row) => ({ key: row.deck_name, name: printableName(row.deck_name, 'Unknown deck'), colors: normalizeColors(row.deck_colors) }),
        'deck',
        side,
      ),
      formats: breakdown(
        rows,
        (row) => ({ key: row.format_label, name: printable(queueText(row.format_label)) || 'Unknown format', colors: '' }),
        'format',
        side,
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
        side,
      ),
      drawQuality: drawQualityOf(rows, side),
      note: side
        ? `${side === 'win' ? 'Wins' : 'Losses'} only, so there is no record or win rate: each share is of the ${counted(rows.length, side)} in this report.`
        : 'Draws and unfinished games are left out of every win rate.',
      matches: side ? null : matchRecordOf(blocks),
    };
  }
  const titled = !summary;
  const pages = options.include.games
    ? cutPages(blocks.map((block, index) => blockLines(block, namesShown, index % 2 === 1)), (lines) => lines.length, titled).map((page) => page.flat())
    : [];
  const made = DAY_YEAR.format(options.madeAt ?? new Date());
  const cut = scope.cut;
  return {
    theme: options.theme,
    palette: options.palette ?? 'standard',
    title: `Games Report – ${heading}`,
    fileName: `${options.fileBase}.pdf`,
    heading,
    headingColors: deckColors,
    // Picked games say how many in their own words ("4 selected games"): no "All decks", no count again.
    subLine: (scope.picked
      ? scopeParts(rows, scope)
      : [...(scope.deck ? [] : ['All decks']), ...scopeParts(rows, scope), counted(rows.length, side)]
    ).join(' · '),
    cutNote: cut
      ? `Every figure on this page is over your newest ${count(cut.newest)} ${noun.many}, not all ${count(cut.of)}.`
      : null,
    listHeading: cut ? `Newest ${count(cut.newest)} ${noun.many}` : `Every ${noun.one}`,
    listRight: cut ? `${count(cut.newest)} of ${count(cut.of)} ${noun.many} · newest first` : `${counted(rows.length, side)} · newest first`,
    followLine: cut
      ? `Your newest ${count(cut.newest)} ${noun.many} follow, newest first${grouped ? ', a Best-of-3 match together' : ''}.`
      : grouped
        ? `Every ${noun.one} follows, newest first, a Best-of-3 match together: ${counted(rows.length, side)}.`
        : `Every ${noun.one} follows, newest first: ${plural(rows.length, 'row')}.`,
    madeLine: `Made ${made} · player not named`,
    footerNote: `${namesShown ? "Opponents' names shown" : "Opponents' names hidden"} · Game times are local time`,
    namesShown,
    gameCount: rows.length,
    summary,
    pages,
    listTitled: titled,
  };
}

/** The file name base for the report's rows and choices (`share/fileName.gamesFileBase`). */
export function gamesReportFileBase(rows: AllGamesRow[], scope: GamesReportScope): string {
  return gamesFileBase({
    deck: scope.deck ?? null,
    days: scope.cut ? null : scope.days,
    since: scope.cut ? null : scope.since,
    until: scope.cut ? null : scope.until,
    newest: scope.cut?.newest ?? null,
    result: scope.result ?? null,
    picked: scope.picked ?? null,
    newestGame: newestStart(rows),
  });
}

