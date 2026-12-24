/**
 * The whole-match report's view model: a summary of the best-of-three match,
 * then every recorded game's own report model (`buildReportModel`, unchanged)
 * in game order. Pure: no React, no fetching. A game whose details could not
 * be read is listed in the summary and has no pages.
 */
import { combinedPlan } from '../../ai/combinedPlan';
import { highlightLabel } from '../../ai/secondOpinion';
import { gameReviewRow, type GameReviewRow } from './review';
import type { AiSavedReview, AiSideboardReply, GameDetail, MatchGameRow } from '../../api';
import { gameFileBase } from '../fileName';
import { matchFileBase, matchGameLine, matchGameWord, matchResultText, type MatchResultText } from '../matchReport';
import { fileFactsOf, turnFacts } from '../shareGame';
import { buildReportModel, nameScrubber, type GameShare, type ReportModel } from './model';
import { printable, queueText } from './text';
import type { ReportPalette, ReportThemeName } from './theme';

/** One game of the match as read for the report: its row from `match_games`, and its payloads when they could be read. */
export interface MatchGameInput {
  row: MatchGameRow;
  detail: GameDetail | null;
  share: GameShare | null;
  /** The game's saved AI Coach answer, printed after its page 1; null for none. */
  review?: AiSavedReview | null;
}

export interface MatchReportOptions {
  matchReview?: AiSavedReview | null;
  theme: ReportThemeName;
  /** Wins in blue with `colorblind`; left out, standard. */
  palette?: ReportPalette;
  hideOpponentName: boolean;
}

export interface MatchSummaryGame {
  number: number;
  /** "Won", "Lost", "Draw", "No result". */
  word: string;
  result: 'win' | 'loss' | 'draw' | null;
  side: 'play' | 'draw' | null;
  turns: number | null;
  /** "12 min". */
  minutes: string | null;
  /** "Opponent conceded on turn 9."; null when the game could not be read. */
  sentence: string | null;
  life: [number, number] | null;
  /** Games 2 and 3: the cards boarded in ("+2x Negate") and out ("−1x Shock"), as the game page lists them; empty for none. */
  swaps: string[];
  available: boolean;
  /** "Game 1 · Won · on the play · 9 turns". */
  line: string;
}

export interface MatchReportGame {
  number: number;
  report: ReportModel;
}

export interface MatchReportModel {
  matchReview?: GameReviewRow;
  theme: ReportThemeName;
  palette: ReportPalette;
  title: string;
  fileName: string;
  /** The first game's date, for the summary page's header. */
  dateText: string;
  myDeck: string;
  myColors: string;
  opponentName: string;
  oppDeck: string | null;
  oppColors: string;
  oppDeckNote: string | null;
  /** "Standard BO3 · Ranked". */
  formatText: string;
  /** "3 games · 34 min". */
  lengthText: string;
  result: MatchResultText;
  summary: MatchSummaryGame[];
  /** Under the games: what the rest of the file holds, and any game it could not read. */
  contents: string;
  /** The games that could be read, in game order, each with its own report. */
  games: MatchReportGame[];
  /** Every card whose image any game draws. */
  images: { cards: string[]; art: string[] };
}

/** "1", "1 and 3", "1, 2 and 3". */
function numbers(list: number[]): string {
  return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

/** What the rest of the file holds, in a sentence or two. */
function contentsOf(m: Pick<MatchReportModel, 'games' | 'summary'>): string {
  const reviews = m.games.filter((game) => game.report.review).map((game) => game.number);
  const parts = ['Each game follows in order: its result and decks, opening hand, life by turn and numbers'];
  if (reviews.length)
    parts.push(`the AI Coach answer saved for ${reviews.length === 1 ? 'game' : 'games'} ${numbers(reviews)}`);
  const text = `${parts.join(', ')}, then turn by turn.`;
  const missing = m.summary.filter((game) => !game.available).map((game) => game.number);
  if (!missing.length) return text;
  return `${text} ${missing.length === 1 ? 'Game' : 'Games'} ${numbers(missing)} could not be read, so ${missing.length === 1 ? 'it has' : 'they have'} no pages here.`;
}

function minutes(seconds: number | null | undefined): string | null {
  return typeof seconds === 'number' && seconds > 0 ? `${Math.max(1, Math.round(seconds / 60))} min` : null;
}

/**
 * Builds the match report from its games in game order. `currentId` is the
 * game the dialog was opened on: its payloads must be among the inputs, and
 * the summary's decks, names and file name come from it.
 */
export function buildMatchReportModel(
  inputs: MatchGameInput[],
  currentId: string,
  options: MatchReportOptions,
): MatchReportModel {
  const current = inputs.find((input) => input.row.game_id === currentId);
  if (!current?.detail || !current.share) throw new Error('The game the report was asked for is not among its inputs.');
  const games: MatchReportGame[] = [];
  const summary: MatchSummaryGame[] = [];
  let first: ReportModel | null = null;
  let currentReport: ReportModel | null = null;
  let totalSeconds = 0;
  for (const [index, input] of inputs.entries()) {
    const number = input.row.game_number ?? index + 1;
    const read = input.detail && input.share ? input : null;
    const report = read
      ? buildReportModel(read.detail!, read.share!, {
          theme: options.theme,
          palette: options.palette,
          hideOpponentName: options.hideOpponentName,
          review: input.review ?? null,
        })
      : null;
    if (report) {
      games.push({ number, report });
      first ??= report;
      if (input.row.game_id === currentId) currentReport = report;
    }
    const outcome = read?.detail?.game.outcome ?? input.row.outcome;
    const turnsOf = read ? turnFacts(read.detail!) : null;
    const turns = turnsOf && turnsOf.agree ? (turnsOf.turns ?? turnsOf.logTurn) : null;
    const wentFirst = read?.detail?.player.went_first;
    const side = wentFirst === 1 ? 'play' : wentFirst === 0 ? 'draw' : null;
    const seconds = read?.detail?.game.duration_seconds ?? input.row.duration_seconds;
    if (typeof seconds === 'number' && seconds > 0) totalSeconds += seconds;
    const life =
      report && report.ending.yourLife !== null && report.ending.theirLife !== null
        ? ([report.ending.yourLife, report.ending.theirLife] as [number, number])
        : null;
    const facts = { number, outcome, side, turns, available: Boolean(report) } as const;
    const changes = report ? read?.detail?.sideboard_changes : null;
    const swaps = changes
      ? [
          ...changes.added.map((entry) => `+${printable(entry)}`),
          ...changes.removed.map((entry) => `−${printable(entry)}`),
        ]
      : [];
    summary.push({
      number,
      word: matchGameWord(outcome),
      result: outcome === 'win' || outcome === 'loss' || outcome === 'draw' ? outcome : null,
      side,
      turns,
      minutes: report ? minutes(seconds) : null,
      sentence: report ? report.ending.sentence : null,
      life,
      swaps,
      available: Boolean(report),
      line: matchGameLine(facts),
    });
  }
  const main: ReportModel | null = currentReport;
  if (!main) throw new Error('The game the report was asked for could not be drawn.');
  const matchReview = options.matchReview;
  const scrubbers = inputs.flatMap((input) =>
    input.detail ? [nameScrubber(input.detail, options.hideOpponentName)] : [],
  );
  const scrub = (text: string) => scrubbers.reduce((value, clean) => clean(value), text);
  const length = [`${inputs.length} games`];
  const total = minutes(totalSeconds);
  if (total) length.push(total);
  return {
    theme: options.theme,
    palette: options.palette ?? 'standard',
    title: `Match report – ${main.myDeck} vs ${main.opponentName}`,
    fileName: `${matchFileBase(gameFileBase(fileFactsOf(current.detail), options.hideOpponentName))}.pdf`,
    dateText: (first ?? main).dateText,
    myDeck: main.myDeck,
    myColors: main.myColors,
    opponentName: main.opponentName,
    oppDeck: main.oppDeck,
    oppColors: main.oppColors,
    oppDeckNote: main.oppDeckNote,
    formatText: queueText(current.detail.game.format_label),
    lengthText: length.join(' · '),
    result: matchResultText(
      summary.map((game) => game.result),
      current.share.match_result,
    ),
    summary,
    ...(matchReview ? { matchReview: matchReviewRow(matchReview, scrub) } : {}),
    contents: (matchReview ? 'The AI Coach match review follows this summary. ' : '') + contentsOf({ games, summary }),
    games,
    images: {
      cards: [...new Set(games.flatMap((game) => game.report.images.cards))],
      art: [...new Set(games.flatMap((game) => game.report.images.art))],
    },
  };
}

// Keep the game number beside every turn, and let long explanations flow over pages.
function matchReviewRow(saved: AiSavedReview, scrub: (text: string) => string): GameReviewRow {
  const r = saved.reply;
  const lines = [r?.verdict, r?.answer];
  function swaps(plan: AiSideboardReply, title: string) {
    lines.push(title, plan.summary, plan.on_play_vs_draw);
    for (const side of ['in', 'out'] as const) {
      for (const line of plan[side]) {
        lines.push((side === 'in' ? 'In' : 'Out') + ' · ' + line.count + '× ' + line.card + ' — ' + line.why);
      }
    }
  }
  if (r) {
    for (const b of r.boarding ?? []) {
      lines.push('Into Game ' + b.game, b.assessment);
      if (b.keep) lines.push('Coach agrees with the submitted list.');
      else if (b.in.length || b.out.length) swaps(b, 'Suggested changes from Game 1');
      else lines.push('No swaps verified.');
    }
    for (const m of r.moments) {
      lines.push(highlightLabel(m), 'Game ' + m.game + ' · Turn ' + m.turn + ' · ' + m.title, m.what_happened, m.advice);
    }
    lines.push(...r.takeaways);
    if (r.plan) {
      const combined = combinedPlan(r.plan);
      if (combined?.includesBase) lines.push('Next time', r.plan.summary, r.plan.on_play_vs_draw);
      else swaps(r.plan, 'Next time');
      if (combined) swaps(combined.shared, 'Play and draw');
      else {
        if (r.plan.on_play) swaps(r.plan.on_play, 'On the play');
        if (r.plan.on_draw) swaps(r.plan.on_draw, 'On the draw');
      }
    }
    lines.push(r.limits, saved.scope?.cut_text, ...(r.dropped ?? []));
  }
  return gameReviewRow(
    { ...saved, status: 'plain', reply: null, text: r ? lines.filter(Boolean).join('\n\n') : saved.text },
    scrub,
    () => null,
  );
}
