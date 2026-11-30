/**
 * How the game ended, worded like the replay's ending card
 * (`ui/src/replay/gameEnd.ts`): Victory, Defeat, Draw or Game over, then the
 * reason and the turn, then final life, turns and length.
 */
import { endReasonLabel, type GameEndResult } from '../../replay/gameEnd';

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
 * say. The tracker stores sentences ("Opponent reached 0 life"); older games
 * stored a concession or a disconnect as one reason, said here as stored.
 * Diagnostic reasons of an unknown result ("Winning seat: 3", "Life totals:
 * ...") and "Arena reported a win" say nothing the headline does not.
 */
export function reasonText(stored: string | null | undefined, result: ReportResult): string | null {
  const reason = String(stored ?? '').trim();
  if (!reason || reason.toLowerCase() === 'unknown') return null;
  const subject = /^(You|Opponent)\b/.exec(reason)?.[1];
  if (/^(You|Opponent) conceded\/disconnected$/.test(reason)) return `${subject} conceded or disconnected`;
  if (/^(You|Opponent) conceded\/left the game$/.test(reason)) return `${subject} conceded or left the game`;
  if (/^(You|Opponent) got decked\b/.test(reason) || /^(You|Opponent) lost to DrawFromEmptyLib/i.test(reason)) {
    return `${subject} drew from an empty library`;
  }
  if (/^(You|Opponent) got poisoned\b/.test(reason)) return `${subject} got 10 poison counters`;
  if (/^Match ended in a forced draw$/i.test(reason)) return 'The game ended in a forced draw';
  if (/^Match ended in a draw$/i.test(reason)) return 'The game ended in a draw';
  if (/^(Winning seat|Life totals):/i.test(reason) || /^Arena reported a (win|loss)$/i.test(reason)) return null;
  if (result === 'unknown' && !subject) return null;
  return endReasonLabel(reason, result);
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
