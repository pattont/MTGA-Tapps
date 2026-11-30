/**
 * How a game ended, in one wording for everything shared: the PDF report
 * says it as stored ("Opponent conceded or disconnected"), the X post and
 * YouTube text in the first person ("They conceded or disconnected"). The
 * words follow the replay's ending card (`replay/gameEnd.endReasonLabel`),
 * with the tracker's older combined reasons said as "conceded or …".
 */
import { endReasonLabel, type GameEndResult } from '../replay/gameEnd';

export type EndKind = 'conceded' | 'left' | 'timeout' | 'poison' | 'decked' | 'life' | 'draw' | 'other';

export interface EndReason {
  /** Who it happened to, when the reason says. */
  subject: 'You' | 'Opponent' | null;
  kind: EndKind;
  /** What happened, without the subject: "conceded or disconnected". */
  verb: string;
  /** The reason as the report prints it: "Opponent conceded or disconnected". */
  text: string;
}

function said(subject: 'You' | 'Opponent' | null, kind: EndKind, verb: string): EndReason {
  return { subject, kind, verb, text: subject ? `${subject} ${verb}` : verb };
}

const KINDS: ReadonlyArray<[RegExp, EndKind]> = [
  [/^conceded$/, 'conceded'],
  [/^(disconnected|conceded or (disconnected|left the game))$/, 'left'],
  [/^timed out$/, 'timeout'],
  [/^reached 0 life$/, 'life'],
  [/^drew from an empty library$/, 'decked'],
  [/^got 10 poison counters$/, 'poison'],
];

/**
 * The stored reason ("Opponent conceded/disconnected", "You lost to
 * DrawFromEmptyLib", or an Arena code), or null when it says nothing the
 * result does not: empty, "unknown", the tracker's diagnostic reasons.
 */
export function endReason(stored: string | null | undefined, result: GameEndResult): EndReason | null {
  const reason = String(stored ?? '').trim();
  if (!reason || reason.toLowerCase() === 'unknown') return null;
  const subject = (/^(You|Opponent)\b/.exec(reason)?.[1] as 'You' | 'Opponent' | undefined) ?? null;
  if (/^(You|Opponent) conceded\/disconnected$/.test(reason)) return said(subject, 'left', 'conceded or disconnected');
  if (/^(You|Opponent) conceded\/left the game$/.test(reason)) return said(subject, 'left', 'conceded or left the game');
  if (/^(You|Opponent) got decked\b/.test(reason) || /^(You|Opponent) lost to DrawFromEmptyLib/i.test(reason)) {
    return said(subject, 'decked', 'drew from an empty library');
  }
  if (/^(You|Opponent) got poisoned\b/.test(reason)) return said(subject, 'poison', 'got 10 poison counters');
  if (/^Match ended in a forced draw$/i.test(reason)) return said(null, 'draw', 'The game ended in a forced draw');
  if (/^Match ended in a draw$/i.test(reason)) return said(null, 'draw', 'The game ended in a draw');
  if (/^(Winning seat|Life totals):/i.test(reason) || /^Arena reported a (win|loss)$/i.test(reason)) return null;
  if (result === 'unknown' && !subject) return null;
  const label = endReasonLabel(reason, result);
  if (!label) return null;
  const parts = /^(You|Opponent) (.+)$/.exec(label);
  if (!parts) return said(null, /draw/i.test(label) ? 'draw' : 'other', label);
  const verb = parts[2];
  const kind = KINDS.find(([pattern]) => pattern.test(verb))?.[1] ?? 'other';
  return said(parts[1] as 'You' | 'Opponent', kind, verb);
}

/**
 * The reason in your own words for a post, when it fits the result: "They
 * conceded or disconnected" for a win the opponent gave up, "I timed out"
 * for a loss on time. Null otherwise.
 */
export function firstPerson(reason: EndReason | null, result: GameEndResult): string | null {
  if (!reason) return null;
  if (result === 'win' && reason.subject === 'Opponent') return `They ${reason.verb}`;
  if (result === 'loss' && reason.subject === 'You') return `I ${reason.verb}`;
  return null;
}
