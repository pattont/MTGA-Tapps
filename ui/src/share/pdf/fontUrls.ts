/**
 * The built font files' urls. Vite emits them as hashed assets that the
 * browser fetches only when a report is made (this module is part of the
 * report's lazy chunk).
 */
import inter400 from './fonts/inter-400.woff?url';
import inter600 from './fonts/inter-600.woff?url';
import inter700 from './fonts/inter-700.woff?url';
import inter800 from './fonts/inter-800.woff?url';
import mana from './fonts/mana-cost.woff?url';
import type { FontSources } from './fonts';

export const FONT_URLS: FontSources = {
  inter: { 400: inter400, 600: inter600, 700: inter700, 800: inter800 },
  mana,
};
