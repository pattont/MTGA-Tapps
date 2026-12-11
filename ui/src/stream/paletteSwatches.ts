/**
 * The colors the Stream Kit's palette choice swaps, for the "What changes"
 * bubble on the Stream Kit page. Copies of stream.css's values (the `.sk`
 * block and the `[data-palette='colorblind']` block): a test holds each to
 * the stylesheet, so change them there first.
 */
export interface PaletteSwatches {
  win: string;
  loss: string;
  /** Card types, in `TYPE_SWATCH_NAMES` order. */
  types: string[];
}

export const TYPE_SWATCH_NAMES = ['creature', 'instant', 'sorcery', 'ench', 'artifact', 'walker', 'land'] as const;

export const PALETTE_SWATCHES: Record<'standard' | 'colorblind', PaletteSwatches> = {
  standard: {
    win: '#63d297',
    loss: '#f07373',
    types: ['#6fbf73', '#5aa9e6', '#e2685b', '#b98be0', '#a8b0ba', '#e6b84a', '#b59a6d'],
  },
  colorblind: {
    win: '#6db3ff',
    loss: '#f07373',
    types: ['#f0e442', '#6cc4f2', '#dd8ebd', '#f7c1e0', '#b8c4d0', '#ff8a4c', '#2fc79a'],
  },
};
