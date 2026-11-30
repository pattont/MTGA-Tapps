/**
 * Player names out of text you wrote (a game's note and tags), for anything
 * shared: the X post, the YouTube description and the PDF report all use
 * this one rule. Your own Arena name never goes out; the opponent's goes out
 * only when Hide opponent's name is off.
 */
import { PRODUCT_NAME } from '../branding';

export interface NameRules {
  opponentName: string | null | undefined;
  playerName: string | null | undefined;
  hideOpponentName: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Every use of `name` that starts a word, in any case, becomes `by`: so
 * "Quillfeather's" and "Quillfeathers" go too, while a name inside another
 * word ("Ana" in "banana") stays. A name of one or two letters must be a
 * whole word. "my" opening a sentence reads "My". The product's own name is
 * never someone's name, whatever a player calls themselves.
 */
export function replaceName(text: string, name: string | null | undefined, by: string): string {
  const needle = String(name ?? '').trim();
  if (!needle) return text;
  const end = needle.length < 3 ? '(?![\\p{L}\\p{N}_])' : '';
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(needle)}${end}`, 'giu');
  const product = Array.from(text.matchAll(new RegExp(escapeRegExp(PRODUCT_NAME), 'gi')), (m) => [m.index, m.index + m[0].length]);
  return text.replace(pattern, (match: string, offset: number) => {
    if (product.some(([from, to]) => offset < to && offset + match.length > from)) return match;
    const before = text.slice(0, offset);
    const opens = before.trim() === '' || /[.!?]\s*$/.test(before) || /\n[ \t]*$/.test(before);
    return opens ? by[0].toUpperCase() + by.slice(1) : by;
  });
}

/** Your note or a tag as it may be shared: the opponent's name "my opponent" while hidden, your own "me" always. */
export function scrubNames(text: string, rules: NameRules): string {
  let out = text;
  if (rules.hideOpponentName) out = replaceName(out, rules.opponentName, 'my opponent');
  return replaceName(out, rules.playerName, 'me');
}
