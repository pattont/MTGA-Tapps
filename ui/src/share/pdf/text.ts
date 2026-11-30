/**
 * Text helpers for the game report: what the embedded fonts can draw, the
 * file name, and the queue label.
 */
import { shareFileBase } from '../fileName';
import { formatInfo } from '../shareGame';

/**
 * Code points the embedded Inter files (the Latin subset) draw, as ranges.
 * Read from the four woff2 files; a character outside them would print as
 * nothing or a box, so the report leaves it out instead.
 */
const INTER_RANGES: readonly [number, number][] = [
  [0x20, 0x7e], [0xa0, 0xac], [0xae, 0xff], [0x131, 0x131], [0x152, 0x153],
  [0x2bb, 0x2bc], [0x2c6, 0x2c6], [0x2da, 0x2da], [0x2dc, 0x2dc],
  [0x2002, 0x2002], [0x2009, 0x2009], [0x2013, 0x2014], [0x2018, 0x201a],
  [0x201c, 0x201e], [0x2022, 0x2022], [0x2026, 0x2026], [0x2032, 0x2033],
  [0x2039, 0x203a], [0x2044, 0x2044], [0x20ac, 0x20ac], [0x2122, 0x2122],
  [0x2191, 0x2191], [0x2193, 0x2193], [0x2212, 0x2212],
];

function drawable(codePoint: number): boolean {
  if (codePoint === 0x0a) return true;
  return INTER_RANGES.some(([low, high]) => codePoint >= low && codePoint <= high);
}

/**
 * The text with only the characters the report's font can draw (composed
 * first, so "é" written as e + accent survives). Runs of spaces left behind
 * collapse to one.
 */
export function printable(text: string): string {
  let out = '';
  for (const char of text.normalize('NFC')) {
    if (drawable(char.codePointAt(0) ?? 0)) out += char;
  }
  return out.replace(/[ \t]{2,}/g, ' ').trim();
}

/** A name the font can draw, or the fallback when nothing readable is left (a name in Japanese, emoji only). */
export function printableName(text: string | null | undefined, fallback: string): string {
  const kept = printable(String(text ?? ''));
  return /[\p{L}\p{N}]/u.test(kept) ? kept : fallback;
}

/**
 * `<your deck>-vs-<their deck>-<date>.pdf`: the Share dialog's rule
 * (`share/fileName.shareFileBase`), so a game's video and report share one
 * name. Never the opponent's player name.
 */
export function reportFileName(yourDeck: string | null | undefined, theirDeck: string | null | undefined, dateIso: string): string {
  return `${shareFileBase(yourDeck, theirDeck, dateIso)}.pdf`;
}

/**
 * The queue as the Share dialog's summary says it (`share/shareGame.formatInfo`):
 * "Standard Best-of-1 (Unranked)" → "Standard BO1 · Casual", "Premier Draft -
 * MSH" → "Premier Draft · MSH".
 */
export function queueText(label: string | null | undefined): string {
  return formatInfo(label).short;
}

/** "2 mulligans", "1 mulligan", "No mulligan". */
export function mulliganText(count: number): string {
  if (count <= 0) return 'No mulligan';
  return `${count} mulligan${count === 1 ? '' : 's'}`;
}

/** Card names carry their type in the console ("Opt (Instant)", "Eluge (Creature 7/7)"). */
export function cleanCardName(name: string): string {
  return name.replace(/\s*\((?:[A-Z][A-Za-z]*(?:[ -][A-Za-z]+)*)(?:\s+-?\d+\/-?\d+)?\)\s*$/u, '').trim();
}
