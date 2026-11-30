/**
 * A post for X: its weighted length, the lines the dialog adds under your
 * text (a YouTube link, the product line, the hashtag) and the composer link.
 */
import { PRODUCT_DOMAIN, X_HANDLE } from '../branding';
import { HASHTAG } from './templates';

/** X's limit for a post without a subscription. */
export const X_POST_LIMIT = 280;
/** Every link counts this much, however long it is. */
export const X_LINK_WEIGHT = 23;
/** Longest video X takes without a subscription, in seconds. */
export const X_VIDEO_LIMIT_SECONDS = 140;
export const X_VIDEO_HELP_URL = 'https://help.x.com/en/using-x/x-videos';
export const YOUTUBE_UPLOAD_URL = 'https://www.youtube.com/upload';

export const X_BRAND_LINE = `Tracked with ${X_HANDLE} · ${PRODUCT_DOMAIN}`;

/** The composer with the text filled in; nothing is posted until you press Post there. */
export function xIntentUrl(text: string): string {
  return `https://x.com/intent/tweet?text=${encodeURIComponent(text)}`;
}

// What X turns into a link: a URL, or a bare domain on a common top-level domain.
const URL_RE = /\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:com|net|org|gg|tv|io|be|co|ly|me|app|dev|gl)\b(?:\/[^\s]*)?/gi;
// Code points X counts once; everything else (CJK, most symbols, emoji) counts twice.
const NARROW: ReadonlyArray<[number, number]> = [
  [0, 4351],
  [8192, 8205],
  [8208, 8223],
  [8242, 8247],
];

function graphemes(value: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(segmenter.segment(value), (part) => part.segment);
  }
  return Array.from(value);
}

/** X's weighted length: most text 1, CJK and emoji 2, any link 23. */
export function xLength(text: string): number {
  let n = 0;
  const rest = text.normalize('NFC').replace(URL_RE, () => {
    n += X_LINK_WEIGHT;
    return '';
  });
  for (const cluster of graphemes(rest)) {
    if (/\p{Extended_Pictographic}/u.test(cluster)) {
      n += 2;
      continue;
    }
    for (const ch of cluster) {
      const cp = ch.codePointAt(0) ?? 0;
      n += NARROW.some(([a, b]) => cp >= a && cp <= b) ? 1 : 2;
    }
  }
  return n;
}

/** A pasted link, when it looks like one; '' otherwise. */
export function validLink(value: string): string {
  const trimmed = value.trim();
  return /^https?:\/\/\S+\.\S+$/i.test(trimmed) ? trimmed : '';
}

export const linkLine = (url: string) => `Full game: ${url}`;

export interface PostOptions {
  /** A YouTube (or any) link; '' for none. */
  link: string;
  brandLine: boolean;
  hashtag: boolean;
}

function extras(options: PostOptions): string[] {
  return [options.brandLine ? X_BRAND_LINE : null, options.hashtag ? HASHTAG : null].filter((line): line is string => !!line);
}

/** Your text, then the link line, then the product line and hashtag. */
export function composePost(core: string, options: PostOptions): string {
  let body = core.replace(/\s+$/, '');
  if (options.link) body = body ? `${body}\n\n${linkLine(options.link)}` : linkLine(options.link);
  const added = extras(options);
  if (!added.length) return body;
  return body ? `${body}\n\n${added.join('\n')}` : added.join('\n');
}

/** The text without the lines the dialog added (any of them, on or off). */
export function postCore(text: string, link: string): string {
  const lines = text.replace(/\s+$/, '').split('\n');
  while (lines.length && [HASHTAG, X_BRAND_LINE, ''].includes(lines[lines.length - 1].trim())) lines.pop();
  const body = lines.join('\n');
  if (!link) return body;
  return body
    .split('\n')
    .filter((line) => line.trim() !== linkLine(link))
    .join('\n')
    .replace(/\s+$/, '');
}
