/**
 * The report's fonts: Inter in four weights for text (react-pdf's built-in
 * Helvetica has two weights and no minus sign) and the Mana symbol font, cut
 * down to the cost symbols, for mana costs. Licences: fonts/LICENSE-*.txt.
 */
import { Font } from '@react-pdf/renderer';

export const TEXT_FONT = 'Inter';
export const MANA_FONT = 'TappsMana';

export interface FontSources {
  inter: Record<400 | 600 | 700 | 800, string>;
  mana: string;
}

let registered: string | null = null;

/** Registers the fonts once per set of sources (react-pdf keeps them globally). */
export function registerReportFonts(sources: FontSources): void {
  const key = JSON.stringify(sources);
  if (registered === key) return;
  Font.register({
    family: TEXT_FONT,
    fonts: ([400, 600, 700, 800] as const).map((weight) => ({ src: sources.inter[weight], fontWeight: weight })),
  });
  Font.register({ family: MANA_FONT, src: sources.mana });
  // Deck and card names are never split with a hyphen.
  Font.registerHyphenationCallback((word) => [word]);
  registered = key;
}

/** mana-font's glyphs for the cost symbols the subset keeps (mana.css `.ms-*::before`). */
export const MANA_GLYPHS: Record<string, number> = {
  w: 0xe600, u: 0xe601, b: 0xe602, r: 0xe603, g: 0xe604,
  0: 0xe605, 1: 0xe606, 2: 0xe607, 3: 0xe608, 4: 0xe609, 5: 0xe60a, 6: 0xe60b, 7: 0xe60c,
  8: 0xe60d, 9: 0xe60e, 10: 0xe60f, 11: 0xe610, 12: 0xe611, 13: 0xe612, 14: 0xe613, 15: 0xe614,
  16: 0xe62a, 17: 0xe62b, 18: 0xe62c, 19: 0xe62d, 20: 0xe62e,
  x: 0xe615, y: 0xe616, z: 0xe617, p: 0xe618, s: 0xe619, c: 0xe904,
};
