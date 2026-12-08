/**
 * How wide a line of the report's regular text is, before it is drawn, so a
 * label can be broken where it reads well instead of where react-pdf would
 * break it (which could leave one word on a line). Pure: the advance widths of
 * Inter 400 (the embedded `inter-400.woff`), in thousandths of an em, for the
 * printable ASCII characters; kerning is left out, and `pages.test.tsx`
 * measures the real lines with the font itself.
 */

/** Advance widths of " " (32) to "~" (126). */
const ASCII = [
  281, 288, 466, 633, 642, 982, 644, 300, 365, 365, 501, 662, 288, 460, 288, 360, 631, 407, 610, 618, 646, 593, 620, 566, 619, 620, 288, 302, 662, 662,
  662, 511, 966, 690, 654, 730, 722, 601, 590, 746, 743, 269, 571, 672, 565, 903, 753, 765, 639, 765, 644, 642, 646, 744, 690, 985, 682, 679, 629, 365,
  360, 365, 471, 456, 323, 562, 612, 571, 612, 583, 370, 613, 591, 242, 242, 549, 242, 876, 591, 600, 612, 612, 376, 528, 327, 591, 562, 818, 546, 562,
  552, 426, 333, 426, 662,
];
const OTHER: Record<string, number> = { '–': 500, '’': 261, '—': 1000, '…': 864 };
/** Any other character: a wide letter, so a guess errs long. */
const UNKNOWN = 760;

/** The width in points of `text` in Inter 400 at `size`. */
export function textWidth(text: string, size: number): number {
  let total = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    total += code >= 32 && code < 127 ? ASCII[code - 32] : (OTHER[char] ?? UNKNOWN);
  }
  return (total * size) / 1000;
}

/**
 * A label on one line when it fits `width`, else on two, broken at the word
 * boundary that keeps the longer line shortest, never leaving a single word
 * on a line when another break would not.
 */
export function labelLines(label: string, width: number, size: number): string[] {
  if (textWidth(label, size) <= width) return [label];
  const words = label.split(' ');
  if (words.length < 2) return [label];
  let best: { lines: string[]; lone: boolean; widest: number } | null = null;
  for (let cut = 1; cut < words.length; cut += 1) {
    const lines = [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
    const lone = cut === 1 || cut === words.length - 1;
    const widest = Math.max(...lines.map((line) => textWidth(line, size)));
    if (!best || (best.lone && !lone) || (best.lone === lone && widest < best.widest)) best = { lines, lone, widest };
  }
  return best!.lines;
}
