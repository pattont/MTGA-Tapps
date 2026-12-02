/**
 * The coach report's view model: everything the PDF shows, shaped from
 * `/api/coach-report`. Pure: no React, no fetching. The names in it are the
 * payload's, which never holds a player name; with names hidden the server
 * has already taken the opponents' out of the notes and tags.
 */
import { colorComboLabel, normalizeColors } from '../../colorCombos';
import { endReason } from '../../share/endReason';
import { num } from '../../share/pdf/layout';
import { printable, printableName } from '../../share/pdf/text';
import type { ReportThemeName } from '../../share/pdf/theme';
import type { CoachLoss, CoachLossesReview, CoachRecord, CoachReportData, CoachReview } from '../coachApi';

export type LossesChoice = 'all' | 'notes' | 'none';

export interface CoachReportOptions {
  theme: ReportThemeName;
  /** Whether the data was asked for with `hide_names=1` (the footer says so). */
  hideNames: boolean;
  /** "Show my name as": printed in the header; nothing names the player otherwise. */
  nickname?: string | null;
  include: {
    /** The tiles, what stands out, matchups and draw quality. */
    summary: boolean;
    /** Losses with notes and tags: every loss, only those with a note or tag, or none. */
    losses: LossesChoice;
    /** A turn-by-turn table for each listed loss (read from the game pages when made). */
    turnTables: boolean;
    /** The losses' saved second opinions (AI), when the payload carries them. */
    reviews?: boolean;
  };
  /** The file name without `.pdf` (`share/fileName.coachFileBase`). */
  fileBase: string;
  /** When the report is made; tests pin it. */
  madeAt?: Date;
}

export interface CoachTile {
  label: string;
  value: string;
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

export interface CoachLossRow {
  gameId: string;
  /** "23 Nov". */
  date: string;
  opponent: string;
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
  flags: string[];
  /** "27 Oct · vs Rakdos Aggro · turn 10 · you reached 0 life". */
  headline: string;
  note: string | null;
  tags: string[];
}

/** A saved second opinion as the report prints it: always marked AI. */
export interface CoachReviewRow {
  gameId: string;
  mark: 'AI';
  /** "23 Nov · vs Rakdos Aggro". */
  heading: string;
  /** "An AI opinion from the game log, gpt-6-luna, 1 Dec 2026". */
  label: string;
  question: string | null;
  verdict: string | null;
  answer: string | null;
  moments: Array<{ turn: string; title: string; text: string; assessment: string }>;
  takeaways: string[];
  /** A reply that was not in the asked format, as written. */
  text: string | null;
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
  /** The document's title metadata. */
  title: string;
  fileName: string;
  deckTitle: string;
  deckColors: string;
  /** "Standard Best-of-1 · 26 Oct – 23 Nov 2026 · 46 games". */
  subLine: string;
  /** "Made 1 Dec 2026 · player not named". */
  madeLine: string;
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
  /** Losses with a note or tags, newest first, for page 1's cards (null with losses left out). */
  notedLosses: CoachLossRow[] | null;
  /** The newest losses for page 1's table. */
  latestLosses: CoachLossRow[];
  /** Every loss the report lists (page 2), newest first. */
  losses: CoachLossRow[];
  /** All losses in the period, listed or not. */
  lossCount: number;
  /** "Page 2: all 19 losses."; null without a page 2. */
  pageNote: string | null;
  /** The games whose turn tables follow, newest first. */
  turnGameIds: string[];
  /** The saved second opinions printed in full (their own pages), newest first. */
  reviews: CoachReviewRow[];
  /** Page 1's teaser: the newest of them. */
  reviewTeaser: CoachReviewRow | null;
  /** The deck's losses review, printed before the game reviews (null when left out). */
  lossesReview: CoachLossesReviewRow | null;
}

/** Losses on page 1's table; the rest are on page 2. */
export const LATEST_LOSSES = 10;
/** Noted losses drawn as cards on page 1. */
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
    { label: 'Mana', value: `${data.flood_games} · ${data.screw_games}`, extra: 'Flood · screw games' },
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
  const named = loss.opponent_deck ? printableName(loss.opponent_deck, '') : '';
  return named || colorComboLabel(loss.colors) || 'Unknown deck';
}

function endingOf(loss: CoachLoss): { short: string; long: string } {
  const reason = endReason(loss.outcome_reason, 'loss');
  if (!reason) return { short: 'lost', long: 'lost' };
  const long = reason.subject === 'You' ? `you ${reason.verb}` : reason.subject === 'Opponent' ? `opponent ${reason.verb}` : reason.text;
  return { short: reason.subject === 'Opponent' ? long : reason.verb, long };
}

function lossRow(loss: CoachLoss): CoachLossRow {
  const opponent = opponentOf(loss);
  const ending = endingOf(loss);
  const date = shortDate(loss.started_at);
  const headline = [date, `vs ${opponent}`, loss.total_turns ? `turn ${loss.total_turns}` : null, ending.long].filter(Boolean).join(' · ');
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
  const flagWords: Record<string, string> = { flood: 'Flood', screw: 'Screw', land_streak: 'Streak' };
  return {
    gameId: loss.game_id,
    date,
    opponent,
    colors: normalizeColors(loss.colors),
    order: loss.went_first === true ? 'Play' : loss.went_first === false ? 'Draw' : null,
    mulligans: String(loss.mulligans ?? 0),
    turns: loss.total_turns ? String(loss.total_turns) : '–',
    ending: ending.short,
    life,
    lands,
    flags: loss.flags.map((flag) => flagWords[flag] ?? flag),
    headline,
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

const ASSESSMENT_WORDS: Record<string, string> = { good: 'Good', mistake: 'Mistake', unclear: 'Unclear', unlucky: 'Unlucky' };

function reviewRow(review: CoachReview): CoachReviewRow {
  const opponent = review.opponent_deck ? printableName(review.opponent_deck, '') : '';
  const against = opponent || colorComboLabel(review.colors) || 'Unknown deck';
  const made = parsed(review.created_at);
  return {
    gameId: review.game_id,
    mark: 'AI',
    heading: `${shortDate(review.started_at)} · vs ${against}`,
    label: `An AI opinion from the game log, ${printable(review.model)}, ${made ? DAY_YEAR.format(made) : '–'}`,
    question: review.question ? printable(review.question) : null,
    verdict: review.verdict ? printable(review.verdict) : null,
    answer: review.answer ? printable(review.answer) : null,
    moments: review.moments.map((moment) => ({
      turn: `T${moment.turn}`,
      title: printable(moment.title),
      text: printable([moment.what_happened, moment.advice].filter(Boolean).join(' ')),
      assessment: ASSESSMENT_WORDS[moment.assessment] ?? 'Unclear',
    })),
    takeaways: review.takeaways.map((item) => printable(item)).filter(Boolean),
    text: review.text ? printable(review.text) : null,
  };
}

const KIND_WORDS: Record<string, string> = { play: 'Play', deck: 'Deck', matchup: 'Matchup', luck: 'Luck' };

function lossesReviewRow(review: CoachLossesReview): CoachLossesReviewRow {
  const made = parsed(review.created_at);
  const sent = review.losses_sent;
  const total = review.losses_total ?? sent;
  return {
    mark: 'AI',
    heading:
      total > sent
        ? `Your ${plural(sent, 'newest loss', 'newest losses')} of ${total}, read together`
        : `Your ${plural(sent, 'loss', 'losses')}, read together`,
    label: `An AI opinion from game summaries, ${printable(review.model)}, ${made ? DAY_YEAR.format(made) : '–'}`,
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

/** The report's model. Losses are listed newest first, as the payload gives them. */
export function coachReportModel(data: CoachReportData, options: CoachReportOptions): CoachReportModel {
  const deckTitle = data.deck ? printableName(data.deck, 'Unknown deck') : 'All decks';
  const sub = [
    data.format_label ? printable(data.format_label) : data.deck ? '' : 'Every format',
    periodText(data.period.first, data.period.last),
    plural(data.games, 'game'),
  ].filter(Boolean);
  const nickname = printable(options.nickname ?? '').slice(0, 40).trim();
  const made = DAY_YEAR.format(options.madeAt ?? new Date());
  const all = data.loss_games.map(lossRow);
  const choice = options.include.losses;
  const listed = choice === 'all' ? all : choice === 'notes' ? all.filter((row) => row.note || row.tags.length) : [];
  const noted = all.filter((row) => row.note || row.tags.length);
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
  const latest = listed.slice(0, LATEST_LOSSES);
  let pageNote: string | null = null;
  if (listed.length) {
    pageNote =
      choice === 'all'
        ? `Page 2: all ${plural(listed.length, 'loss', 'losses')}.`
        : `Page 2: the ${plural(listed.length, 'loss', 'losses')} with your notes.`;
    if (options.include.turnTables) pageNote += ' Then each loss turn by turn.';
  }
  const lossesReview = options.include.reviews && data.losses_review ? lossesReviewRow(data.losses_review) : null;
  const reviewCount = options.include.reviews ? (data.reviews ?? []).length + (lossesReview ? 1 : 0) : 0;
  if (reviewCount) {
    const said = `${plural(reviewCount, 'saved second opinion')} (AI) in full`;
    pageNote = pageNote ? `${pageNote} ${said.charAt(0).toUpperCase()}${said.slice(1)} after the losses.` : `${said.charAt(0).toUpperCase()}${said.slice(1)} on the next pages.`;
  }
  const names = options.hideNames ? "Opponents' names hidden" : "Opponents' names shown";
  const reviews = options.include.reviews ? (data.reviews ?? []).map(reviewRow) : [];
  return {
    theme: options.theme,
    title: `Coach report – ${deckTitle}`,
    fileName: `${options.fileBase}.pdf`,
    deckTitle,
    deckColors: normalizeColors(data.deck_colors),
    subLine: sub.join(' · '),
    madeLine: `Made ${made} · ${nickname || 'player not named'}`,
    footerNote: `${names} · Game dates are local time`,
    summary,
    notedLosses: choice === 'none' ? null : noted,
    latestLosses: latest,
    losses: listed,
    lossCount: all.length,
    pageNote,
    turnGameIds: options.include.turnTables ? listed.map((row) => row.gameId) : [],
    reviews,
    reviewTeaser: reviews[0] ?? null,
    lossesReview,
  };
}
