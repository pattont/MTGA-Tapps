/**
 * The dashboard's color palette, a per-browser choice like the theme (kept in
 * localStorage, never in settings.json). `colorblind` sets
 * `<html data-palette="colorblind">`, under which styles.css shows wins in
 * blue (--success / --success-rgb); losses stay red. index.html applies the
 * stored choice before first paint, with the same key and values.
 */
export type PaletteName = 'standard' | 'colorblind';

export const PALETTE_STORAGE_KEY = 'tapps.palette';

/** The stored palette; anything else, or no storage at all, is standard. */
export function readPalette(): PaletteName {
  try {
    return localStorage.getItem(PALETTE_STORAGE_KEY) === 'colorblind' ? 'colorblind' : 'standard';
  } catch {
    return 'standard';
  }
}

/** Puts the palette on the page: the attribute for colorblind, none for standard. */
export function applyPalette(palette: PaletteName, root: HTMLElement = document.documentElement): void {
  if (palette === 'colorblind') {
    root.dataset.palette = 'colorblind';
  } else {
    delete root.dataset.palette;
  }
}

/** Remembers the palette for this browser and applies it. */
export function persistPalette(palette: PaletteName): void {
  try {
    localStorage.setItem(PALETTE_STORAGE_KEY, palette);
  } catch {
    // Storage refused (private mode): the choice still applies to this page.
  }
  applyPalette(palette);
}
