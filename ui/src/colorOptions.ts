import { colorComboLabel, normalizeColors } from './colorCombos';

/** One choice of a color picker (`components/ColorSelect`). */
export interface ColorOption {
  /** WUBRG letters, e.g. "BG". */
  value: string;
  /** "Golgari", "Mono-Red". */
  label: string;
  /** How many rows hold it (games on the Replay list, decks on a deck list). */
  games: number;
}

/**
 * The color combinations a picker offers: those the rows hold, most rows
 * first, then by name. Rows with no color known are not listed.
 */
export function countColorOptions(colors: Array<string | null | undefined>): ColorOption[] {
  const counts = new Map<string, number>();
  for (const value of colors) {
    const letters = normalizeColors(value);
    if (letters) counts.set(letters, (counts.get(letters) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, games]) => ({ value, label: colorComboLabel(value) ?? value, games }))
    .sort((a, b) => b.games - a.games || a.label.localeCompare(b.label));
}

/** Whether a row's colors are exactly the picked combination ('' picks everything). */
export function hasColors(rowColors: string | null | undefined, picked: string): boolean {
  return !picked || normalizeColors(rowColors) === picked;
}
