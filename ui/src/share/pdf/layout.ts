/** Letter portrait in points (612 × 792). */
export const PAGE_W = 612;
export const MARGIN = 36;
export const CONTENT_W = PAGE_W - MARGIN * 2;
/** Space every page keeps for the brand header (drawn on every page) and the footer. */
export const PAGE_TOP = 96;
export const PAGE_BOTTOM = 74;
/** The dark theme's card-art band across the top of page 1. */
export const HERO_H = 186;
/** The turn table's fixed columns. */
export const COLS = { turn: 50, life: 46 };
/** A card image's height over its width (Scryfall's 488 × 680). */
export const CARD_RATIO = 680 / 488;
/** An art crop's width over its height (Scryfall's 626 × 457). */
export const ART_RATIO = 626 / 457;

/** "−3" with a real minus sign; "+2" for a gain. */
export function signed(value: number): string {
  if (value < 0) return `−${Math.abs(value)}`;
  return value > 0 ? `+${value}` : '0';
}

/** A number as printed, with a real minus sign. */
export function num(value: number): string {
  return value < 0 ? `−${Math.abs(value)}` : String(value);
}

/** "Eluge, the Shoreless Sea" → "Eluge" (legendary names are long in tight spots). */
export function shortName(name: string): string {
  return name.split(',')[0].trim();
}
