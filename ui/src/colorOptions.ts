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

const COLOR_WORDS: Record<string, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' };

/**
 * The choices a typed search leaves, in their order: every word typed must be
 * part of the combination's name ("gol", "mono"), one of its colors' names
 * ("green" finds every combination with green) or its letters ("bg").
 */
export function searchColorOptions(options: ColorOption[], query: string): ColorOption[] {
  const words = query.toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return options;
  return options.filter((option) => {
    const letters = option.value.toLocaleLowerCase();
    const names = Array.from(option.value).map((letter) => COLOR_WORDS[letter] ?? '');
    const label = option.label.toLocaleLowerCase();
    return words.every((word) => label.includes(word) || word === letters || names.some((name) => name.startsWith(word)));
  });
}
