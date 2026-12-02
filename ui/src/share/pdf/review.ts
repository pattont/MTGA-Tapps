/**
 * A saved game review (Second opinion) as the PDF reports print it: the game
 * report's own page and each review on the coach report's Second opinions
 * pages. Pure: no React, no fetching. Every string here has already been
 * through the caller's name rule and `printable`; this module only shapes.
 */
import type { AiSavedReview } from '../../api';
import { LIMITS_TEXT } from '../../ai/secondOpinion';
import { printable } from './text';
import type { ReportTheme } from './theme';

export type ReviewAssessment = 'good' | 'mistake' | 'unclear' | 'unlucky';

export interface ReviewMomentRow {
  turn: number;
  /** Whose turn it was, when the report knows; null otherwise. */
  owner: 'you' | 'opponent' | null;
  title: string;
  assessment: ReviewAssessment;
  /** "Mistake". */
  tag: string;
  whatHappened: string;
  advice: string | null;
}

/** One saved game review as a report prints it: always marked AI. */
export interface GameReviewRow {
  mark: 'AI';
  /** "An AI opinion from the game log, gpt-6-luna, 1 Dec 2026". */
  label: string;
  question: string | null;
  verdict: string | null;
  answer: string | null;
  confidence: 'high' | 'medium' | 'low' | null;
  moments: ReviewMomentRow[];
  takeaways: string[];
  /** What the model said it could not see. */
  limits: string | null;
  /** What the checks left out of the answer (a turn outside the game, a card not in it). */
  dropped: string[];
  /** A reply that was not in the asked format, as written, by paragraph; null for a structured one. */
  text: string[] | null;
}

/** The coach report's note over its Second opinions pages, and the game report's under its heading. */
export const OPINION_NOTE =
  "An opinion written from the game log, not a ruling: it cannot see the opponent's hand, the library or the player's reasons, and it can misread a card.";

/** What no game review can see, as Game Detail's section says it. */
export const STANDING_LIMITS = LIMITS_TEXT;

const ASSESSMENT_WORDS: Record<ReviewAssessment, string> = { good: 'Good', mistake: 'Mistake', unclear: 'Unclear', unlucky: 'Unlucky' };

const DAY_YEAR = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function parsed(value: string | null | undefined): Date | null {
  if (!value) return null;
  // A stored time has no zone: it is local time, which Date reads it as.
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "An AI opinion from the game log, gpt-6-luna, 1 Dec 2026" ("from game summaries" for a losses review). */
export function reviewLabel(source: 'game log' | 'game summaries', model: string, createdAt: string | null | undefined): string {
  const made = parsed(createdAt);
  return `An AI opinion from ${source === 'game log' ? 'the game log' : 'game summaries'}, ${printable(model)}, ${made ? DAY_YEAR.format(made) : '–'}`;
}

export function assessmentOf(value: string | null | undefined): ReviewAssessment {
  return value === 'good' || value === 'mistake' || value === 'unlucky' ? value : 'unclear';
}

export function assessmentWord(value: ReviewAssessment): string {
  return ASSESSMENT_WORDS[value];
}

/** An assessment's colour and tint: the dashboard's (good green, mistake red, unclear amber, unlucky blue). */
export function toneOf(t: ReportTheme, assessment: ReviewAssessment): { fg: string; bg: string } {
  if (assessment === 'good') return { fg: t.success, bg: t.successBg };
  if (assessment === 'mistake') return { fg: t.danger, bg: t.dangerBg };
  if (assessment === 'unlucky') return { fg: t.unlucky, bg: t.unluckyBg };
  return { fg: t.accentStrong, bg: t.noteBg };
}

/** "High confidence"; null when the model gave none. */
export function confidenceWord(value: GameReviewRow['confidence']): string | null {
  return value ? `${value[0].toUpperCase()}${value.slice(1)} confidence` : null;
}

/** A plain reply's paragraphs (blank lines between them), each one cleaned by `clean`. */
export function paragraphsOf(text: string, clean: (text: string) => string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((part) => clean(part.split('\n').map((line) => line.trim()).join('\n')))
    .filter(Boolean);
}

function confidenceOf(value: unknown): GameReviewRow['confidence'] {
  return value === 'high' || value === 'medium' || value === 'low' ? value : null;
}

/**
 * The game report's row for the newest saved review of its game. `clean`
 * takes the names out and keeps what the font draws (the report's note rule);
 * `owner` says whose turn a turn was.
 */
export function gameReviewRow(
  review: AiSavedReview,
  clean: (text: string) => string,
  owner: (turn: number) => 'you' | 'opponent' | null,
): GameReviewRow {
  const text = (value: string | null | undefined) => {
    const out = value ? clean(String(value)) : '';
    return out || null;
  };
  const reply = review.status === 'structured' ? review.reply : null;
  const base = {
    mark: 'AI' as const,
    label: reviewLabel('game log', review.model, review.created_at),
    question: text(review.question),
  };
  if (!reply) {
    return {
      ...base,
      verdict: null,
      answer: null,
      confidence: null,
      moments: [],
      takeaways: [],
      limits: null,
      dropped: [],
      text: paragraphsOf(String(review.text ?? ''), clean),
    };
  }
  return {
    ...base,
    verdict: text(reply.verdict),
    answer: text(reply.answer),
    confidence: confidenceOf(reply.confidence),
    moments: (reply.moments ?? []).map((moment) => {
      const assessment = assessmentOf(moment.assessment);
      return {
        turn: moment.turn,
        owner: owner(moment.turn),
        title: text(moment.title) ?? `Turn ${moment.turn}`,
        assessment,
        tag: assessmentWord(assessment),
        whatHappened: text(moment.what_happened) ?? '',
        advice: text(moment.advice),
      };
    }),
    takeaways: (reply.takeaways ?? []).map((item) => text(item)).filter((item): item is string => Boolean(item)),
    limits: text(reply.limits),
    dropped: (reply.dropped ?? []).map((item) => text(item)).filter((item): item is string => Boolean(item)),
    text: null,
  };
}
