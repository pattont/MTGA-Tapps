/**
 * Text helpers for the game report: what the embedded fonts can draw, the
 * file name, and the queue label.
 */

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
 * One part of the report's file name: lower case, accents dropped, any run
 * of other characters as one hyphen, trailing tags in parentheses ("(2)",
 * "(X)", "(Reddit)") dropped.
 *
 * Kept private to the report on purpose: the Share dialog's
 * `ui/src/share/fileName.ts` (`shareFileBase`) writes the same rule, and the
 * merge points this module at it.
 */
function fileSlug(text: string | null | undefined): string {
  let value = String(text ?? '').trim();
  while (/\s*\([^()]*\)\s*$/u.test(value)) value = value.replace(/\s*\([^()]*\)\s*$/u, '');
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** `<your deck>-vs-<their deck>-<date>.pdf`; never the opponent's player name. */
export function reportFileName(yourDeck: string | null | undefined, theirDeck: string | null | undefined, dateIso: string): string {
  const yours = fileSlug(yourDeck) || 'my-deck';
  const theirs = fileSlug(theirDeck) || 'opponent';
  const day = /^\d{4}-\d{2}-\d{2}/.exec(dateIso)?.[0];
  return `${yours}-vs-${theirs}${day ? `-${day}` : ''}.pdf`;
}

/**
 * The queue as the dashboard words it, shorter: "Standard Best-of-1
 * (Unranked)" → "Standard BO1 · Casual"; "(Ranked)" → "· Ranked". Labels
 * without a best-of ("Premier Draft - MSH", "Brawl") stay as they are.
 */
export function queueText(label: string | null | undefined): string {
  const text = String(label ?? '').trim();
  return text
    .replace(/Best-of-(\d)/, 'BO$1')
    .replace(/\s*\(Unranked\)$/, ' · Casual')
    .replace(/\s*\(Ranked\)$/, ' · Ranked');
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
