import type { ReactNode } from 'react';

/** A square of one color. Give `color`, or a class that sets the background from the theme. */
export const Swatch = ({ color, className }: { color?: string; className?: string }) => (
  <i className={className ? `palette-swatch ${className}` : 'palette-swatch'} style={color ? { background: color } : undefined} />
);

/** A row of small dots, one a color. */
export const Dots = ({ colors }: { colors: string[] }) => (
  <span className="palette-dots">
    {colors.map((color, index) => (
      <i key={index} style={{ background: color }} />
    ))}
  </span>
);

/** One change inside the bubble: words and swatches, decoration beside the bubble's hidden sentence. */
export const PaletteChange = ({ children }: { children: ReactNode }) => (
  <span className="palette-change" aria-hidden="true">
    {children}
  </span>
);

/**
 * The "What Colorblind changes" bubble beside a Colors choice (Settings →
 * Appearance, the Stream Kit page). `spoken` is the sentence a screen reader
 * gets after the heading; the swatches are decoration. `dark` keeps the
 * widgets' dark in both themes, for colors made for a dark background.
 */
export function PaletteBubble({ spoken, dark = false, children }: { spoken: string; dark?: boolean; children: ReactNode }) {
  return (
    <div className={dark ? 'palette-changes palette-changes-dark' : 'palette-changes'}>
      <strong>What Colorblind changes</strong>
      <span className="visually-hidden">: {spoken}</span>
      {children}
    </div>
  );
}
