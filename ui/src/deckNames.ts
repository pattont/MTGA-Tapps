/** Opponent deck names the player sets: the colour word and type rules the
 * name editor shares with the tracker (`deck_names.compose_name` and
 * `deck_name_edits.clean_type` in src/mtga_tracker). */
import { colorComboLabel } from './colorCombos';

/** The longest type the player may give a deck, after trimming (the server's limit). */
export const MAX_TYPE_LENGTH = 30;

export const EDITOR_COLORS: { letter: string; name: string }[] = [
  { letter: 'W', name: 'White' },
  { letter: 'U', name: 'Blue' },
  { letter: 'B', name: 'Black' },
  { letter: 'R', name: 'Red' },
  { letter: 'G', name: 'Green' },
];

/** WUBRG letters only, in WUBRG order: what the editor's toggles hold. */
export function editorColors(value: string | null | undefined): string {
  const seen = new Set(Array.from(String(value ?? '').toUpperCase()));
  return EDITOR_COLORS.map((color) => color.letter)
    .filter((letter) => seen.has(letter))
    .join('');
}

/** The colour word of a name: the combination's name for one to three colours,
 * "4c", "5c", or "Colorless" for none. */
export function deckColorWord(colors: string | null | undefined): string {
  const letters = editorColors(colors);
  if (letters.length === 0) {
    return 'Colorless';
  }
  if (letters.length === 4) {
    return '4c';
  }
  if (letters.length === 5) {
    return '5c';
  }
  return colorComboLabel(letters) ?? letters;
}

/** A type as the server stores it: trimmed, runs of spaces read as one. */
export function cleanDeckType(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

/** The name the editor's choice reads as ("Azorius Flash"). */
export function composeDeckName(colors: string, type: string): string {
  return `${deckColorWord(colors)} ${cleanDeckType(type)}`;
}

/** Without regard to ASCII case, the way the tracker compares names. */
export function foldName(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/** The type the editor starts from for a name: the payload's when it sends one,
 * else the name without its leading colour word. */
export function typeOfName(name: string, colors: string | null | undefined, type?: string | null): string {
  if (typeof type === 'string') {
    return type;
  }
  const words = [colorComboLabel(colors), deckColorWord(colors)].filter((word): word is string => !!word);
  for (const word of words) {
    if (foldName(name).startsWith(`${foldName(word)} `)) {
      return name.slice(word.length + 1).trim();
    }
  }
  return name;
}

/** The suggestions in order (the format's types, then the player's), each once. */
export function typeSuggestions(types: readonly string[], usedTypes: readonly string[] = []): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of [...types, ...usedTypes]) {
    const text = cleanDeckType(item);
    const key = foldName(text);
    if (text && !seen.has(key)) {
      seen.add(key);
      out.push(text);
    }
  }
  return out;
}
