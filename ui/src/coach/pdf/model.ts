/**
 * The deck report's view model: everything the PDF shows, shaped from
 * `/api/coach-report`. Pure: no React, no fetching. The names in it are the
 * payload's, which never holds a player name; with names hidden the server
 * has already taken the opponents' out of the notes and tags.
 */
import { colorComboLabel, normalizeColors } from '../../colorCombos';
import { opponentCommander } from '../../commanderNames';
import { drawStatusOf, type DrawStatus } from '../../drawStatus';
import { matchOutcome, matchScore, type MatchTally } from '../../matchResult';
import { rollUpMatches, unionColors, type MatchRollupGame } from '../../matchRollup';
import { endReason } from '../../share/endReason';
import { CONTENT_W, num } from '../../share/pdf/layout';
import { assessmentOf, assessmentWord, paragraphsOf, reviewLabel, type GameReviewRow } from '../../share/pdf/review';
import { printable, printableName } from '../../share/pdf/text';
import type { ReportPalette, ReportThemeName } from '../../share/pdf/theme';
import type { CoachLoss, CoachLossesReview, CoachRecord, CoachReportData, CoachReview } from '../coachApi';
import { combatFitsUnder, combatModel, deckListModel, type CombatModel, type DeckListModel } from './deckPages';
import { textWidth } from './textWidth';

/** Which of the listed games: every one, only those with a note or tag, or none. */
export type LossesChoice = 'all' | 'notes' | 'none';
/** Which games the report lists: the losses (the report as it always was), the wins, or both. */
export type CoachResults = 'losses' | 'wins' | 'both';

export interface CoachReportOptions {
  theme: ReportThemeName;
  /** Wins in blue with `colorblind`; left out, standard. */
  palette?: ReportPalette;
  /** Whether the data was asked for with `hide_names=1` (the footer says so). */
  hideNames: boolean;
  include: {
    /** The tiles, what stands out, matchups and draw quality. */
    summary: boolean;
    /** The listed games with notes and tags: every one, only those with a note or tag, or none. */
    losses: LossesChoice;
    /** Which games are listed (losses when left out). The losses review prints only with the losses. */
    results?: CoachResults;
    /** A turn-by-turn table for each listed game (read from the game pages when made). */
    turnTables: boolean;
    /** The listed games' saved AI Coach answers, when the payload carries them. */
    reviews?: boolean;
    /** The deck's cards after page 1, when the payload carries them (one deck). */
    deckList?: boolean;
    /** Combat & Resources after the deck list, when the payload carries it. */
    combat?: boolean;
  };
  /** The file name without `.pdf` (`share/fileName.coachFileBase`). */
  fileBase: string;
  /** When the report is made; tests pin it. */
  madeAt?: Date;
}

export interface CoachTile {
  label: string;
  value: string | { flood: number; screw: number };
  extra: string;
  tone?: 'play' | 'draw';
}

export interface CoachMatchupRow {
  name: string;
  /** No deck name: only the opponents' colours were known. */
  unnamed: boolean;
  games: number;
  record: string;
  /** Wins over decided games, 0 to 1; null with none decided. */
  winShare: number | null;
}

/** One listed game (a loss or a win): the row of the tables and the noted cards. */
export interface CoachGameRow {
  gameId: string;
  result: 'loss' | 'win';
  /** "23 Nov". */
  date: string;
  /** The opponent deck's name, or in a Brawl game whose opponent commander is known, the commander (partners " / "). */
  opponent: string;
  /**
   * A Brawl game: the opponent deck's name, drawn muted after the commander,
   * set only when both fit the opponent column on one line.
   */
  opponentDeck?: string;
  colors: string;
  order: 'Play' | 'Draw' | null;
  mulligans: string;
  turns: string;
  /** "conceded", "reached 0 life". */
  ending: string;
  /** "6–6": your life, then theirs. */
  life: string;
  /** "5 / 7.3", seen against expected. */
  lands: string;
  /** The Draw Status (`drawStatus.ts`: Flood, else Mana screw, else Land streak), one a game. */
  draw: DrawStatus;
  /** Its word in the Draws column: "Flood", "Screw", "Land streak"; null for a normal game. */
  drawWord: string | null;
  /**
   * "27 Oct · vs Rakdos Aggro · turn 10 · you reached 0 life" ("27 Oct · Lost vs …" with wins and losses listed;
   * "… · game 2 of a Bo3 · …" for a Best-of-3 game).
   */
  headline: string;
  /** A turn table's heading: "27 Oct · vs Rakdos Aggro" ("27 Oct · Won vs …" with both listed; "… · game 2" in a Best-of-3). */
  title: string;
  /** The game's number in its Best-of-3 match; null for a Bo1 game (or a number not known). */
  game: number | null;
  /** "G2" for a game of a Best-of-3, null otherwise. */
  gameTag: string | null;
  note: string | null;
  tags: string[];
}

/**
 * A Best-of-3 match on the full list: one line with what its games share and
 * the whole match's result, then its listed games under it.
 */
export interface CoachMatchLine {
  /** The match's earliest listed game's day. */
  date: string;
  opponent: string;
  /** Every listed game's opponent colours. */
  colors: string;
  /** The match's result, null while it has none (not finished). */
  result: 'win' | 'loss' | 'draw' | null;
  /** "Match won 2–1", "Match lost · game score 1–0, ended early", "Game score 1–0". */
  resultText: string;
  /** "2 of 3 games listed"; null when every recorded game of the match is listed. */
  listedText: string | null;
}

/** The full list's entries, newest first: a single game, or a Best-of-3 match with its listed games (G1, G2, G3). */
export type CoachListItem = { kind: 'game'; row: CoachGameRow } | { kind: 'match'; key: string; line: CoachMatchLine; rows: CoachGameRow[] };

/** A saved AI Coach answer as the report prints it (`share/pdf/review`): always marked AI. */
export interface CoachReviewRow extends GameReviewRow {
  gameId: string;
  /** "23 Nov · vs Rakdos Aggro". */
  heading: string;
}

/** The deck's losses review as the report prints it: marked AI, its losses by letter. */
export interface CoachLossesReviewRow {
  mark: 'AI';
  /** "Your 10 newest losses of 19, read together". */
  heading: string;
  /** "An AI opinion from game summaries, gpt-6-luna, 1 Dec 2026". */
  label: string;
  summary: string | null;
  patterns: Array<{ title: string; games: string; kind: string | null; text: string }>;
  luck: string | null;
  nextSteps: string[];
  /** "A  23 Nov · vs Selesnya Counters · turn 18". */
  key: Array<{ letter: string; text: string }>;
  text: string | null;
}

export interface CoachReportModel {
  theme: ReportThemeName;
  palette: ReportPalette;
  /** The document's title metadata. */
  title: string;
  fileName: string;
  deckTitle: string;
  deckColors: string;
  /** "Standard Best-of-1 · 26 Oct – 23 Nov 2026 · 46 games". */
  subLine: string;
  /** "Made 1 Dec 2026 · player not named". */
  madeLine: string;
  /** What the report's games are, for "none" lines: "in this period", or "in these 25 games" for the newest N. */
  inScope: string;
  footerNote: string;
  summary: {
    tiles: CoachTile[];
    standouts: Array<{ title: string; text: string }>;
    matchups: CoachMatchupRow[];
    /** "29 more decks, 31 games: 16–13"; null when every deck is listed. */
    matchupsRest: string | null;
    /** The draw-quality paragraph; null with no game to read. */
    drawText: string | null;
  } | null;
  /** Which games are listed. */
  results: CoachResults;
  /** Both listed: each row carries a W / L mark. */
  marks: boolean;
  /** The words for the listed games ("Latest losses", "Every win", "Games with your notes"). */
  words: CoachWords;
  /** Listed games with a note or tags, newest first, for page 1's cards (null with the list left out). */
  notedGames: CoachGameRow[] | null;
  /** The newest listed games for page 1's table. */
  latestGames: CoachGameRow[];
  /** Every game the report lists (page 2), newest first. */
  games: CoachGameRow[];
  /** The same games as page 2 draws them: a Best-of-3 match's games together under its line, newest match first. */
  listItems: CoachListItem[];
  /** All the period's games of the chosen results (losses, wins or both), listed or not. */
  gameCount: number;
  /** "Page 2: all 19 losses." ("Page 2: the deck list. Page 3: all 19 losses."); null with nothing after page 1. */
  pageNote: string | null;
  /** The games whose turn tables follow, newest first. */
  turnGameIds: string[];
  /** The saved AI Coach answers printed in full (their own pages), newest first. */
  reviews: CoachReviewRow[];
  /** Page 1's teaser: the newest of them. */
  reviewTeaser: CoachReviewRow | null;
  /** The deck's losses review, printed before the game reviews (null when left out). */
  lossesReview: CoachLossesReviewRow | null;
  /** The deck's list, cut into pages, after page 1 (null when left out or with no list). */
  deckList: DeckListModel | null;
  /** Combat & Resources (null when left out or with no stats). */
  combat: CombatModel | null;
  /** Combat & Resources on a page of its own (else under the deck list's last page). */
  combatOwnPage: boolean;
  /** The page the full list of games starts on: 2, or later after the deck pages. */
  listPage: number;
}

/** The words for the listed games, one set per choice. */
export interface CoachWords {
  /** "loss", "win", "game". */
  one: string;
  /** "losses", "wins", "games". */
  many: string;
  /** Page 1's table: "Latest losses". */
  latest: string;
  /** Page 1's cards and page 2's title for only those with notes: "Losses with your notes". */
  noted: string;
  /** Page 2's title with every one listed: "Every loss". */
  every: string;
  /** "No losses in this period." */
  none: string;
}

const WORDS: Record<CoachResults, CoachWords> = {
  losses: {
    one: 'loss',
    many: 'losses',
    latest: 'Latest losses',
    noted: 'Losses with your notes',
    every: 'Every loss',
    none: 'No losses in this period.',
  },
  wins: { one: 'win', many: 'wins', latest: 'Latest wins', noted: 'Wins with your notes', every: 'Every win', none: 'No wins in this period.' },
  both: {
    one: 'game',
    many: 'games',
    latest: 'Latest games',
    noted: 'Games with your notes',
    every: 'Every win and loss',
    none: 'No wins or losses in this period.',
  },
};

/** Listed games on page 1's table; the rest are on page 2. */
export const LATEST_GAMES = 10;
/** Noted games drawn as cards on page 1. */
export const NOTED_ON_PAGE_ONE = 3;

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const DAY_YEAR = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function parsed(value: string | null | undefined): Date | null {
  if (!value) return null;
  // A stored time has no zone: it is local time, which Date reads it as.
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function shortDate(value: string | null | undefined): string {
  const date = parsed(value);
  return date ? DAY.format(date) : '–';
}

/**
 * The newest-N cut the payload states (`newest=`): the newest `newest` of the
 * `of` games of all time. Null for a period, and when the newest N left no
 * game out: that report holds every game, and reads as one.
 */
export function newestCut(period: CoachReportData['period']): { newest: number; of: number } | null {
  const newest = period.newest ?? 0;
  const of = period.of ?? 0;
  return newest > 0 && of > newest ? { newest, of } : null;
}

/** "26 Oct – 23 Nov 2026", or "1 Dec 2025 – 3 Jan 2026" across a year. */
export function periodText(first: string | null | undefined, last: string | null | undefined): string {
  const a = parsed(first);
  const b = parsed(last);
  if (!a || !b) return a ? DAY_YEAR.format(a) : b ? DAY_YEAR.format(b) : '';
  if (DAY_YEAR.format(a) === DAY_YEAR.format(b)) return DAY_YEAR.format(a);
  return a.getFullYear() === b.getFullYear() ? `${DAY.format(a)} – ${DAY_YEAR.format(b)}` : `${DAY_YEAR.format(a)} – ${DAY_YEAR.format(b)}`;
}

function plural(count: number, word: string, many = `${word}s`): string {
  return `${count} ${count === 1 ? word : many}`;
}

function record(row: { wins: number; losses: number }): string {
  return `${row.wins}–${row.losses}`;
}

function rate(value: number | null | undefined): string {
  if (value === null || value === undefined) return '–';
  return `${Math.round(value * 10) / 10}%`;
}

function recordTile(label: string, value: CoachRecord, tone?: 'play' | 'draw'): CoachTile {
  const decided = value.wins + value.losses;
  return { label, value: record(value), extra: decided ? rate(value.win_rate) : 'No games', tone };
}

function tilesOf(data: CoachReportData): CoachTile[] {
  const ranked = data.ranked.wins + data.ranked.losses;
  return [
    { label: 'Record', value: record(data), extra: `${rate(data.win_rate)} · ${plural(data.games, 'game')}` },
    ranked ? recordTile('Ranked', data.ranked) : recordTile('Casual', data.unranked),
    recordTile('On the play', data.play, 'play'),
    recordTile('On the draw', data.draw, 'draw'),
    { label: 'Mana', value: { flood: data.flood_games, screw: data.screw_games }, extra: 'Flood · screw games' },
    {
      label: 'Game length',
      value: data.avg_turns === null || data.avg_turns === undefined ? '–' : String(data.avg_turns),
      extra: 'turns on average',
    },
  ];
}

function drawTextOf(data: CoachReportData): string | null {
  if (!data.classified_games) return null;
  const rateText =
    data.deck_lands && data.deck_size ? ` against the deck's expected rate (${data.deck_lands} lands in ${data.deck_size})` : ' against each deck’s expected rate';
  const flags: string[] = [];
  const lossWord = (count: number) => (count === 1 ? 'a loss' : `${count} losses`);
  if (data.flood_games) {
    flags.push(`flood in ${plural(data.flood_games, 'game')} (${data.flood_losses ? lossWord(data.flood_losses) : 'no loss'})`);
  }
  if (data.screw_games) {
    flags.push(`mana screw in ${plural(data.screw_games, 'game')} (${data.screw_losses ? lossWord(data.screw_losses) : 'no loss'})`);
  }
  const normal = `no flag in ${flags.length ? 'the other ' : ''}${plural(data.normal_games, 'game')}`;
  const list = flags.length ? `${flags.join(', ')}, ${normal}` : normal;
  const mana = data.flood_losses + data.screw_losses;
  const lead = `Lands seen per game${rateText}: ${list}.`;
  if (!data.losses) return lead;
  if (!mana) return `${lead} Mana explains none of the ${plural(data.losses, 'loss', 'losses')}.`;
  return `${lead} Mana explains at most ${mana} of the ${plural(data.losses, 'loss', 'losses')}.`;
}

function opponentOf(loss: CoachLoss): string {
  const commander = opponentCommander(loss);
  const named = commander ? printableName(commander, '') : '';
  if (named) return named;
  return deckOpponentOf(loss);
}

function deckOpponentOf(loss: CoachLoss): string {
  const named = loss.opponent_deck ? printableName(loss.opponent_deck, '') : '';
  return named || colorComboLabel(loss.colors) || 'Unknown deck';
}

/** The game tables' fixed columns (`CoachLosses` draws them); the opponent column takes what is left. */
export const GAME_COLS = { result: 22, date: 38, order: 32, mull: 26, turns: 28, ending: 96, life: 38, lands: 50, flags: 66 };
/** A game row's side padding. */
export const ROW_PAD_X = 5;
/**
 * The opponent column's room with every column drawn (W/L and Draws) inside
 * page 1's frame, less its right padding: the narrowest it gets.
 */
export const OPPONENT_ROOM =
  CONTENT_W - 1.5 - 2 * ROW_PAD_X - Object.values(GAME_COLS).reduce((sum, width) => sum + width, 0) - 6;
/** The opponent's name and deck name are 8 pt; the name is semi-bold, a little wider than `textWidth`'s regular. */
const ROW_TEXT = 8;
const SEMIBOLD = 1.08;

/**
 * Does a commander, then its deck's name in the muted style, fit the
 * opponent column on one line (with the colour pips and a Best-of-3 game's
 * tag)? Otherwise the row names the commander alone.
 */
export function commanderAndDeckFit(commander: string, deck: string, colors: string, tagged: boolean): boolean {
  const pips = normalizeColors(colors).length;
  const pipsWidth = pips ? pips * 7.5 + (pips - 1) + 4 : 0;
  const tagWidth = tagged ? textWidth('G3', 6.5) * SEMIBOLD + 4 : 0;
  const width = textWidth(commander, ROW_TEXT) * SEMIBOLD + 4 + textWidth(`· ${deck}`, ROW_TEXT) + pipsWidth + tagWidth;
  return width <= OPPONENT_ROOM;
}

function endingOf(loss: CoachLoss, result: 'loss' | 'win'): { short: string; long: string } {
  const reason = endReason(loss.outcome_reason, result);
  const plain = result === 'win' ? 'won' : 'lost';
  if (!reason) return { short: plain, long: plain };
  const long = reason.subject === 'You' ? `you ${reason.verb}` : reason.subject === 'Opponent' ? `opponent ${reason.verb}` : reason.text;
  // The table's column is narrow: "opp. reached 0 life" fits where "opponent reached 0 life" was cut.
  return { short: reason.subject === 'Opponent' ? `opp. ${reason.verb}` : reason.verb, long };
}

/** The game's number in a Best-of-3 match; null for a Bo1 game or a number not known. */
function gameNumberOf(loss: CoachLoss): number | null {
  return (loss.best_of ?? 1) > 1 && loss.game_number ? loss.game_number : null;
}

/** The Draws column's words: the dashboard's Draw Status, short. */
export const DRAW_WORDS: Record<DrawStatus, string | null> = { flood: 'Flood', screw: 'Screw', streak: 'Land streak', normal: null };

const MATCH_WORDS: Record<string, string> = { win: 'won', loss: 'lost', draw: 'drawn' };

/**
 * A match's result in words, by the one rule: the result the payload carries
 * (`match_results.match_outcome`: stored, else two game wins) through
 * `matchOutcome`, its score from the player's side, and `matchScore`'s
 * "ended early" when the stored result is not what the score says. A match
 * with no result yet reads as its game score only.
 */
export function matchResultText(tally: MatchTally): string {
  const score = `${tally.match_wins ?? 0}–${tally.match_losses ?? 0}`;
  const outcome = tally.match_result ? matchOutcome(tally, null) : null;
  if (!outcome) return `Game score ${score}`;
  const word = MATCH_WORDS[outcome] ?? outcome;
  if (outcome !== 'draw' && matchScore(tally).note) return `Match ${word} · game score ${score}, ended early`;
  return `Match ${word} ${score}`;
}

type Listed = MatchRollupGame & { row: CoachGameRow; source: CoachLoss };

/**
 * The full list's entries (`rollUpMatches`, the rollup the Overview and All
 * Games use): the listed games of one Best-of-3 match together, where its
 * newest listed game is, in playing order under one line; a Bo1 game alone.
 * The line's score and result are the whole match's, listed games or not.
 */
export function listItemsOf(rows: CoachGameRow[], sources: Map<string, CoachLoss>): CoachListItem[] {
  const listed: Listed[] = [];
  for (const row of rows) {
    const source = sources.get(row.gameId);
    if (!source) continue;
    listed.push({
      game_id: row.gameId,
      match_id: source.match_id ?? null,
      game_number: source.game_number,
      best_of: source.best_of,
      started_at: source.started_at ?? '',
      outcome: row.result,
      match_result: source.match_result ?? null,
      match_wins: source.match_wins ?? 0,
      match_losses: source.match_losses ?? 0,
      row,
      source,
    });
  }
  return rollUpMatches(listed, () => ({})).map((item): CoachListItem => {
    if (!item.match_row || !item.sub_games) return { kind: 'game', row: item.row };
    const games = item.sub_games;
    const source = games[0].source;
    const days = games.map((game) => game.source.started_at ?? '').filter(Boolean).sort();
    const total = source.match_games ?? 0;
    return {
      kind: 'match',
      key: item.match_id ?? item.game_id,
      line: {
        date: shortDate(days[0] ?? null),
        opponent: games[0].row.opponent,
        colors: normalizeColors(unionColors(games.map((game) => game.row.colors))),
        result: source.match_result ? (matchOutcome(source, null) as CoachMatchLine['result']) : null,
        resultText: matchResultText(source),
        listedText: total > games.length ? `${games.length} of ${plural(total, 'game')} listed` : null,
      },
      rows: games.map((game) => game.row),
    };
  });
}

/** A listed game's row; `marked` (wins and losses listed together) says Won or Lost before the opponent. */
function gameRow(loss: CoachLoss, result: 'loss' | 'win', marked: boolean): CoachGameRow {
  const opponent = opponentOf(loss);
  const ending = endingOf(loss, result);
  const date = shortDate(loss.started_at);
  const against = `${marked ? (result === 'win' ? 'Won ' : 'Lost ') : ''}vs ${opponent}`;
  const game = gameNumberOf(loss);
  const headline = [date, against, game ? `game ${game} of a Bo3` : null, loss.total_turns ? `turn ${loss.total_turns}` : null, ending.long]
    .filter(Boolean)
    .join(' · ');
  const life =
    loss.player_life === null || loss.player_life === undefined || loss.opponent_life === null || loss.opponent_life === undefined
      ? '–'
      : `${num(loss.player_life)}–${num(loss.opponent_life)}`;
  const lands =
    loss.lands_seen === null || loss.lands_seen === undefined
      ? '–'
      : loss.expected_lands_seen === null || loss.expected_lands_seen === undefined
        ? String(loss.lands_seen)
        : `${loss.lands_seen} / ${Math.round(loss.expected_lands_seen * 10) / 10}`;
  const draw = drawStatusOf({
    is_flood: loss.flags.includes('flood'),
    is_screw: loss.flags.includes('screw'),
    is_land_streak: loss.flags.includes('land_streak'),
  });
  const commanderDeck = opponentCommander(loss) && loss.opponent_deck ? printableName(loss.opponent_deck, '') : '';
  const opponentDeck =
    commanderDeck && commanderDeck !== opponent && commanderAndDeckFit(opponent, commanderDeck, loss.colors, Boolean(game)) ? commanderDeck : null;
  return {
    gameId: loss.game_id,
    result,
    date,
    opponent,
    ...(opponentDeck ? { opponentDeck } : {}),
    colors: normalizeColors(loss.colors),
    order: loss.went_first === true ? 'Play' : loss.went_first === false ? 'Draw' : null,
    mulligans: String(loss.mulligans ?? 0),
    turns: loss.total_turns ? String(loss.total_turns) : '–',
    ending: ending.short,
    life,
    lands,
    draw,
    drawWord: DRAW_WORDS[draw],
    headline,
    title: game ? `${date} · ${against} · game ${game}` : `${date} · ${against}`,
    game,
    gameTag: game ? `G${game}` : null,
    note: printable(loss.note ?? '') || null,
    tags: loss.tags.map((tag) => printable(tag)).filter(Boolean),
  };
}

function matchupRows(data: CoachReportData): { rows: CoachMatchupRow[]; rest: string | null } {
  const rows = data.matchups.map((row) => {
    const decided = row.wins + row.losses;
    return {
      name: row.opponent_deck ? printableName(row.opponent_deck, 'Unknown deck') : 'Not named',
      unnamed: !row.opponent_deck,
      games: row.games,
      record: record(row),
      winShare: decided ? row.wins / decided : null,
    };
  });
  const rest = data.matchups_rest;
  const restText = rest.decks
    ? `${plural(rest.decks, 'more deck')}, ${plural(rest.games, 'game')}: ${record(rest)}`
    : null;
  return { rows, rest: restText };
}

/** A saved game review; `mark` (wins and losses listed together) says Won or Lost before the opponent. */
function reviewRow(review: CoachReview, mark: 'Won ' | 'Lost ' | '' = '', game: number | null = null): CoachReviewRow {
  const opponent = review.opponent_deck ? printableName(review.opponent_deck, '') : '';
  const against = opponent || colorComboLabel(review.colors) || 'Unknown deck';
  const text = (value: string | null | undefined) => (value ? printable(value) || null : null);
  const plain = review.status === 'plain' || Boolean(review.text);
  return {
    gameId: review.game_id,
    mark: 'AI',
    heading: `${shortDate(review.started_at)} · ${mark}vs ${against}${game ? ` · game ${game}` : ''}`,
    label: reviewLabel('game log', review.model, review.created_at),
    question: text(review.question),
    verdict: text(review.verdict),
    answer: text(review.answer),
    confidence: null,
    moments: review.moments.map((moment) => {
      const assessment = assessmentOf(moment.assessment);
      return {
        turn: moment.turn,
        owner: null,
        title: printable(moment.title) || `Turn ${moment.turn}`,
        assessment,
        tag: assessmentWord(assessment),
        whatHappened: printable(moment.what_happened ?? ''),
        advice: text(moment.advice),
      };
    }),
    takeaways: review.takeaways.map((item) => printable(item)).filter(Boolean),
    limits: null,
    dropped: [],
    text: plain ? paragraphsOf(String(review.text ?? ''), printable) : null,
  };
}

const KIND_WORDS: Record<string, string> = { play: 'Play', deck: 'Deck', matchup: 'Matchup', luck: 'Luck' };

function lossesReviewRow(review: CoachLossesReview): CoachLossesReviewRow {
  const sent = review.losses_sent;
  const total = review.losses_total ?? sent;
  return {
    mark: 'AI',
    heading:
      total > sent
        ? `Your ${plural(sent, 'newest loss', 'newest losses')} of ${total}, read together`
        : `Your ${plural(sent, 'loss', 'losses')}, read together`,
    label: reviewLabel('game summaries', review.model, review.created_at),
    summary: review.summary ? printable(review.summary) : null,
    patterns: review.patterns.map((pattern) => ({
      title: printable(pattern.title),
      games: pattern.games.join(' '),
      kind: pattern.kind ? (KIND_WORDS[pattern.kind] ?? null) : null,
      text: printable([pattern.explanation, pattern.advice ? `Try: ${pattern.advice}` : ''].filter(Boolean).join(' ')),
    })),
    luck: review.luck_note ? printable(review.luck_note) : null,
    nextSteps: review.next_steps.map((item) => printable(item)).filter(Boolean),
    key: review.games.map((game) => {
      const opponent = game.opponent_deck ? printableName(game.opponent_deck, '') : '';
      const against = opponent || colorComboLabel(game.colors) || 'Unknown deck';
      const parts = [shortDate(game.started_at), `vs ${against}`];
      if (game.total_turns) parts.push(`turn ${game.total_turns}`);
      return { letter: game.letter, text: parts.join(' · ') };
    }),
    text: review.text ? printable(review.text) : null,
  };
}

/** Newest first, as the payload orders each list (its start, then its id), so two lists merge as one. */
function newestFirst<T extends { started_at: string | null; game_id: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const at = a.started_at ?? '';
    const bt = b.started_at ?? '';
    if (at !== bt) return at < bt ? 1 : -1;
    return a.game_id === b.game_id ? 0 : a.game_id < b.game_id ? 1 : -1;
  });
}

/**
 * The report's model. The listed games (losses, wins or both, as chosen) are
 * newest first, as the payload gives them; with both, the two lists are
 * merged into one and each row is marked won or lost.
 */
export function coachReportModel(data: CoachReportData, options: CoachReportOptions): CoachReportModel {
  const deckTitle = data.deck ? printableName(data.deck, 'Unknown deck') : 'All decks';
  const cut = newestCut(data.period);
  // The newest N: "Newest 25 games · 12 Oct – 1 Dec 2026", the count said once.
  const sub = [
    data.format_label ? printable(data.format_label) : data.deck ? '' : 'Every format',
    cut ? `Newest ${plural(cut.newest, 'game')}` : '',
    periodText(data.period.first, data.period.last),
    cut ? '' : plural(data.games, 'game'),
  ].filter(Boolean);
  const made = DAY_YEAR.format(options.madeAt ?? new Date());
  const results: CoachResults = options.include.results ?? 'losses';
  const withLosses = results !== 'wins';
  const withWins = results !== 'losses';
  const marks = results === 'both';
  const words = cut ? { ...WORDS[results], none: WORDS[results].none.replace('in this period', `in these ${cut.newest} games`) } : WORDS[results];
  const wins = withWins ? (data.win_games ?? []) : [];
  const result = new Map<string, 'loss' | 'win'>([
    ...wins.map((game) => [game.game_id, 'win'] as const),
    ...(withLosses ? data.loss_games : []).map((game) => [game.game_id, 'loss'] as const),
  ]);
  const source = marks ? newestFirst([...data.loss_games, ...wins]) : withLosses ? data.loss_games : wins;
  const all = source.map((game) => gameRow(game, result.get(game.game_id) ?? 'loss', marks));
  const choice = options.include.losses;
  const noted = all.filter((row) => row.note || row.tags.length);
  const listed = choice === 'all' ? all : choice === 'notes' ? noted : [];
  let summary: CoachReportModel['summary'] = null;
  if (options.include.summary) {
    const { rows, rest } = matchupRows(data);
    summary = {
      tiles: tilesOf(data),
      standouts: data.standouts.slice(0, 3).map((item) => ({ title: printable(item.title), text: printable(item.text) })),
      matchups: rows,
      matchupsRest: rest,
      drawText: drawTextOf(data),
    };
  }
  const latest = listed.slice(0, LATEST_GAMES);
  const deckList = options.include.deckList && data.deck && data.deck_list ? deckListModel(data.deck, data.deck_list.cards) : null;
  const combat = options.include.combat ? combatModel(data.interaction) : null;
  const lastDeckPage = deckList ? deckList.pages[deckList.pages.length - 1] : null;
  const combatOwnPage = combat ? !combatFitsUnder(lastDeckPage, combat) : false;
  // The deck pages come right after page 1; the listed games after them.
  const deckPages = (deckList?.pages.length ?? 0) + (combatOwnPage ? 1 : 0);
  const listPage = 2 + deckPages;
  const deckWords = deckList && combat ? 'the deck list and Combat & Resources' : deckList ? 'the deck list' : combat ? 'Combat & Resources' : '';
  let pageNote: string | null = deckPages ? `${deckPages > 1 ? `Pages 2–${listPage - 1}` : 'Page 2'}: ${deckWords}.` : null;
  if (listed.length) {
    let listNote: string;
    if (choice === 'notes') listNote = `Page ${listPage}: the ${plural(listed.length, words.one, words.many)} with your notes.`;
    else if (marks) {
      const winCount = listed.filter((row) => row.result === 'win').length;
      listNote = `Page ${listPage}: all ${plural(winCount, 'win')} and ${plural(listed.length - winCount, 'loss', 'losses')}.`;
    } else listNote = `Page ${listPage}: all ${plural(listed.length, words.one, words.many)}.`;
    if (options.include.turnTables) listNote += ` Then each ${words.one} turn by turn.`;
    pageNote = pageNote ? `${pageNote} ${listNote}` : listNote;
  }
  const lossesReview = options.include.reviews && withLosses && data.losses_review ? lossesReviewRow(data.losses_review) : null;
  const lossReviews = options.include.reviews && withLosses ? (data.reviews ?? []) : [];
  const winReviews = options.include.reviews && withWins ? (data.win_reviews ?? []) : [];
  // One list keeps the payload's order; two are merged newest first.
  const savedGames = marks ? newestFirst([...lossReviews, ...winReviews]) : [...lossReviews, ...winReviews];
  const gameOf = new Map(all.map((row) => [row.gameId, row.game]));
  const reviews = savedGames.map((review) =>
    reviewRow(review, marks ? (result.get(review.game_id) === 'win' ? 'Won ' : 'Lost ') : '', gameOf.get(review.game_id) ?? null),
  );
  const reviewCount = reviews.length + (lossesReview ? 1 : 0);
  if (reviewCount) {
    const said = `${plural(reviewCount, 'saved AI Coach answer')} in full`;
    const upper = `${said.charAt(0).toUpperCase()}${said.slice(1)}`;
    pageNote = pageNote ? `${pageNote} ${upper} after the ${words.many}.` : `${upper} on the next pages.`;
  }
  const names = options.hideNames ? "Opponents' names hidden" : "Opponents' names shown";
  return {
    theme: options.theme,
    palette: options.palette ?? 'standard',
    title: `Deck Report – ${deckTitle}`,
    fileName: `${options.fileBase}.pdf`,
    deckTitle,
    deckColors: normalizeColors(data.deck_colors),
    subLine: sub.join(' · '),
    madeLine: `Made ${made} · player not named`,
    footerNote: `${names} · Game dates are local time`,
    inScope: cut ? `in these ${cut.newest} games` : 'in this period',
    summary,
    results,
    marks,
    words,
    notedGames: choice === 'none' ? null : noted,
    latestGames: latest,
    games: listed,
    listItems: listItemsOf(listed, new Map(source.map((game) => [game.game_id, game]))),
    gameCount: all.length,
    pageNote,
    turnGameIds: options.include.turnTables ? listed.map((row) => row.gameId) : [],
    reviews,
    reviewTeaser: reviews[0] ?? null,
    lossesReview,
    deckList,
    combat,
    combatOwnPage,
    listPage,
  };
}
