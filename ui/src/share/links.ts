/**
 * Links in text, the way X counts them: any `http://` or `https://` address
 * (trailing punctuation such as `).` is not part of it), or a bare domain on
 * a known ending ("tappstracker.com", "example.co.uk"). The X counter counts
 * them, and the name rule (share/names) never alters them.
 */

/** Characters that end a sentence after a link, not part of the link. */
const TRAILING = `.,;:!?'"’”)\\]}>`;

/** Endings X turns into a link without a scheme; a two-letter country code may follow ("co.uk", "com.au"). */
const KNOWN_ENDINGS = 'com|net|org|edu|gov|io|gg|tv|me|co|ly|be|gl|app|dev|info|biz|xyz|live|link|uk|us|ca|de|fr|jp|au|nl|es|it|eu';

const SCHEME = String.raw`https?:\/\/[^\s<>"]+`;
const BARE = String.raw`(?<![\p{L}\p{N}@._-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+(?:${KNOWN_ENDINGS})(?:\.[a-z]{2})?(?![\p{L}\p{N}-])(?:\/[^\s<>"]*)?`;

/** Every link in the text, with its trailing punctuation trimmed off. */
export function findLinks(text: string): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  for (const match of text.matchAll(new RegExp(`${SCHEME}|${BARE}`, 'giu'))) {
    let end = (match.index ?? 0) + match[0].length;
    while (end > (match.index ?? 0) + 1 && TRAILING.includes(text[end - 1])) end -= 1;
    out.push({ start: match.index ?? 0, end });
  }
  return out;
}
