/**
 * How the game ended, worded like the replay's ending card
 * (`ui/src/replay/gameEnd.ts`): Victory, Defeat, Draw or Game over, then the
 * reason and the turn, then final life, turns and length.
 */
import type { GameEndResult } from '../../replay/gameEnd';
import { endReason } from '../endReason';

export type ReportResult = GameEndResult;

const HEADLINES: Record<ReportResult, string> = {
  win: 'Victory',
  loss: 'Defeat',
  draw: 'Draw',
  unknown: 'Game over',
};

/** The result tile's word. */
const TILE_WORDS: Record<ReportResult, string> = {
  win: 'WIN',
  loss: 'LOSS',
  draw: 'DRAW',
  unknown: 'UNKNOWN',
};

export function reportResult(outcome: string | null | undefined): ReportResult {
  return outcome === 'win' || outcome === 'loss' || outcome === 'draw' ? outcome : 'unknown';
}

/**
 * The stored reason as a sentence fragment, or null when there is nothing to
 * say: the wording every shared text uses (`share/endReason`), so the report
 * and the post say the same thing.
 */
export function reasonText(stored: string | null | undefined, result: ReportResult): string | null {
  return endReason(stored, result)?.text ?? null;
}

export interface ReportEnding {
  result: ReportResult;
  /** "Victory", "Defeat", "Draw", "Game over". */
  headline: string;
  /** The result tile's word: WIN, LOSS, DRAW, UNKNOWN. */
  tileWord: string;
  /** Under the tile's word: the reason, or a line of its own for a draw or an unknown result. */
  tileLine: string | null;
  /** "Opponent conceded on turn 16." */
  sentence: string;
  yourLife: number | null;
  theirLife: number | null;
  /** "16 turns", "10 min": whichever are known. */
  facts: string[];
}

export interface EndingInput {
  outcome: string | null | undefined;
  reason: string | null | undefined;
  turn: number | null | undefined;
  totalTurns: number | null | undefined;
  durationSeconds: number | null | undefined;
  yourLife: number | null | undefined;
  theirLife: number | null | undefined;
}

export function describeEnding(input: EndingInput): ReportEnding {
  const result = reportResult(input.outcome);
  const reason = reasonText(input.reason, result);
  const turn = typeof input.turn === 'number' && input.turn > 0 ? input.turn : null;
  const onTurn = turn ? ` on turn ${turn}` : '';
  let sentence: string;
  if (reason) {
    sentence = `${reason}${onTurn}.`;
  } else if (result === 'draw') {
    sentence = `The game ended in a draw${onTurn}.`;
  } else if (result === 'unknown') {
    sentence = turn ? `The game ended on turn ${turn}; the result was not recorded.` : 'The result was not recorded.';
  } else {
    sentence = turn ? `The game ended on turn ${turn}.` : 'The game ended.';
  }
  const facts: string[] = [];
  const turns = input.totalTurns ?? turn;
  if (turns) facts.push(`${turns} turn${turns === 1 ? '' : 's'}`);
  if (typeof input.durationSeconds === 'number' && input.durationSeconds > 0) {
    facts.push(`${Math.max(1, Math.round(input.durationSeconds / 60))} min`);
  }
  let tileLine: string | null = reason;
  if (result === 'draw') tileLine = /forced/.test(reason ?? '') ? 'Forced draw' : null;
  if (result === 'unknown') tileLine = 'Result not recorded';
  return {
    result,
    headline: HEADLINES[result],
    tileWord: TILE_WORDS[result],
    tileLine,
    sentence,
    yourLife: typeof input.yourLife === 'number' ? input.yourLife : null,
    theirLife: typeof input.theirLife === 'number' ? input.theirLife : null,
    facts,
  };
}
