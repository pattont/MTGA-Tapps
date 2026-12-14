/** The handful of line glyphs the overlay uses — inline SVG, no icon library. */

const stroke = { fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;

export function Chevron({ dir }: { dir: 'left' | 'right' | 'down' }) {
  const d = dir === 'right' ? 'M9 6l6 6-6 6' : dir === 'left' ? 'M15 6l-6 6 6 6' : 'M6 9l6 6 6-6';
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" {...stroke}>
      <path d={d} />
    </svg>
  );
}

export function Pin({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" {...stroke} fill={filled ? 'currentColor' : 'none'}>
      <path d="M12 17v5" />
      <path d="M9 3h6l-1 7 3 3H7l3-3z" />
    </svg>
  );
}

export function Gear() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" {...stroke}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}

export function Close() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" {...stroke}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

/** The bar's panel buttons: an eye while the panel shows, struck through while it is folded. */
export function Eye({ off }: { off: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" {...stroke}>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {off ? <path d="M4 4l16 16" /> : null}
    </svg>
  );
}

/** The card mark as a white line drawing, for the minimal bar (the image is gold and red). */
export function CardMarkMono({ onMouseDown }: { onMouseDown?: (event: MouseEvent) => void }) {
  return (
    <svg class="logo mono" viewBox="0 0 180 252" width="11" height="16" role="img" aria-label="Tapps Tracker" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" onMouseDown={onMouseDown}>
      <rect x="11" y="11" width="158" height="230" rx="20" stroke-width="20" />
      <path d="M58 188 L92 158 L124 126" stroke-width="20" />
      <circle cx="126" cy="122" r="20" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Six dots: something that can be dragged. */
export function Grip() {
  return (
    <svg class="grip" viewBox="0 0 8 14" width="8" height="14" aria-hidden="true" fill="currentColor">
      {[2, 7, 12].map((y) => (
        <>
          <circle cx="2" cy={y} r="1.1" />
          <circle cx="6" cy={y} r="1.1" />
        </>
      ))}
    </svg>
  );
}
