/**
 * Player names out of text the player wrote (a game's note and tags) and out
 * of the opponent's deck name, for everything shared: the X post, the YouTube
 * text, the PDF report, the file names and the exported video. One rule:
 *
 * - Both the name and the text are composed (NFC) first; apostrophe forms
 *   (' ’ ‘ ʼ) match each other, any run of whitespace matches the spaces in a
 *   name of several words, case is ignored, and Turkish İ / ı match i / I.
 * - In spaced scripts the name must be a whole word, possibly with a
 *   possessive ('s, ’s, a trailing '): "Bob's" goes, "Bobby" and "time" (for
 *   "Tim") stay. In unspaced scripts (Chinese, Japanese, Korean, Thai and
 *   their neighbours) the name matches anywhere.
 * - The product name, its X handle, any link or domain and a card name in
 *   brackets ("[Opt]") are never altered.
 * - The opponent's name and the player's are replaced in one pass, so one
 *   replacement can never rewrite the other's output.
 *
 * Tapps never adds the player's Arena name to anything it writes; it is taken
 * out of the note ("me"), and left in the player's own deck name, which is
 * theirs to name.
 */
import { PRODUCT_NAME, X_HANDLE } from '../branding';
import { findLinks } from './links';

export interface NameRules {
  opponentName: string | null | undefined;
  playerName: string | null | undefined;
  hideOpponentName: boolean;
}

const APOSTROPHES = `'’‘ʼ`;
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const WORD = String.raw`[\p{L}\p{N}\p{M}_]`;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

function charPattern(ch: string): string {
  if (APOSTROPHES.includes(ch)) return `[${APOSTROPHES}]`;
  if ('iIıİ'.includes(ch)) return '[iIıİ]';
  if (ch === 'ß' || ch === 'ẞ') return '(?:ß|ẞ|ss)';
  return escapeRegExp(ch);
}

/** The name as a pattern, with a group for a possessive in spaced scripts; null for an empty name. */
function namePattern(name: string | null | undefined, group: string): string | null {
  const words = String(name ?? '').normalize('NFC').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const body = words.map((word) => Array.from(word).map(charPattern).join('')).join(String.raw`\s+`);
  if (UNSPACED.test(words.join(''))) return `(?<${group}>${body})`;
  return `(?<!${WORD})(?<${group}>${body})(?<${group}s>[${APOSTROPHES}]s?)?(?!${WORD})`;
}

/** Text ranges never touched: the product name, the X handle, links and domains, card names in brackets. */
function protectedRanges(text: string): Array<{ start: number; end: number }> {
  const ranges = findLinks(text);
  for (const match of text.matchAll(/\[[^[\]\n]*\]/g)) {
    ranges.push({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length });
  }
  for (const fixed of [PRODUCT_NAME, X_HANDLE]) {
    for (const match of text.matchAll(new RegExp(escapeRegExp(fixed), 'gi'))) {
      ranges.push({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length });
    }
  }
  return ranges;
}

type Role = 'opp' | 'me';

function matcher(names: Array<[Role, string | null | undefined]>): RegExp | null {
  const parts = names
    .map(([role, name]) => ({ role, name: String(name ?? '').trim(), pattern: namePattern(name, role) }))
    .filter((part) => part.pattern)
    // The longer name first, so "Bob Smith" wins over "Bob".
    .sort((a, b) => b.name.length - a.name.length)
    .map((part) => part.pattern);
  return parts.length ? new RegExp(parts.join('|'), 'giu') : null;
}

function opensSentence(before: string): boolean {
  return before.trim() === '' || /[.!?]\s*$/.test(before) || /\n[ \t]*$/.test(before);
}

/**
 * The opponent's name replaced by `by` under the same rule (a possessive
 * kept: "Bob's" → "Opponent's"), for text that is not a sentence of the
 * player's, such as the exported video's captions. Composed (NFC).
 */
export function replaceOpponentName(text: string, name: string | null | undefined, by: string): string {
  const source = text.normalize('NFC');
  const pattern = matcher([['opp', name]]);
  if (!pattern) return source;
  const keep = protectedRanges(source);
  return source.replace(pattern, (...args: unknown[]) => {
    const match = args[0] as string;
    const groups = args[args.length - 1] as Record<string, string | undefined>;
    const offset = args[args.length - 3] as number;
    if (keep.some(({ start, end }) => offset < end && offset + match.length > start)) return match;
    return `${by}${groups.opps ?? ''}`;
  });
}

/**
 * The text with the names out: the opponent's becomes "my opponent" (keeping
 * a possessive) while hidden, the player's own becomes "me" ("my" for a
 * possessive) always. Composed (NFC).
 */
export function scrubNames(text: string, rules: NameRules): string {
  const source = text.normalize('NFC');
  const pattern = matcher([
    ['opp', rules.hideOpponentName ? rules.opponentName : null],
    ['me', rules.playerName],
  ]);
  if (!pattern) return source;
  const keep = protectedRanges(source);
  return source.replace(pattern, (...args: unknown[]) => {
    const match = args[0] as string;
    const groups = args[args.length - 1] as Record<string, string | undefined>;
    const offset = args[args.length - 3] as number;
    if (keep.some(({ start, end }) => offset < end && offset + match.length > start)) return match;
    const possessive = groups.opps ?? groups.mes ?? '';
    let by: string;
    if (groups.opp !== undefined) by = `my opponent${possessive}`;
    else by = possessive ? 'my' : 'me';
    return opensSentence(source.slice(0, offset)) ? by[0].toUpperCase() + by.slice(1) : by;
  });
}

/** Whether the name appears in the text under the same rule (the dialog's check before it resets an edited box). */
export function containsName(text: string, name: string | null | undefined): boolean {
  const source = text.normalize('NFC');
  const pattern = matcher([['opp', name]]);
  if (!pattern) return false;
  const keep = protectedRanges(source);
  for (const match of source.matchAll(pattern)) {
    const offset = match.index ?? 0;
    if (!keep.some(({ start, end }) => offset < end && offset + match[0].length > start)) return true;
  }
  return false;
}

/**
 * The opponent's deck name without their player name, for a shared game that
 * hides it ("Zed's Boros" → "Boros"); null when nothing meaningful is left, so
 * the caller falls back to the colours' name.
 */
export function deckWithoutName(deck: string | null | undefined, name: string | null | undefined): string | null {
  const source = String(deck ?? '').normalize('NFC').trim();
  if (!source) return null;
  const pattern = matcher([['opp', name]]);
  if (!pattern) return source;
  const out = source
    .replace(pattern, ' ')
    .replace(/\(\s*\)/g, ' ')
    // A hyphen or dash left hanging where the name was ("Mono-Zed Aggro" → "Mono Aggro").
    .replace(/(?<=[\p{L}\p{N}])[-–—]\s+|\s+[-–—](?=[\p{L}\p{N}])/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—·:,;|/&+'’]+|[\s\-–—·:,;|/&+'’]+$/gu, '')
    .trim();
  return /[\p{L}\p{N}]/u.test(out) ? out : null;
}
