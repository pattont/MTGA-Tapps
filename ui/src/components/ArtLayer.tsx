import { useEffect, useState, type AriaRole } from 'react';
import { formatCardName } from '../format';
import { CardLink } from './CardLink';
import { ART_LOAD_TIMEOUT_MS } from './DeckVisual';

/**
 * The art address to draw as a CSS background: the first one, and the second
 * once the first has failed. A CSS background cannot try another address on
 * its own, and Scryfall often has a new set's cards by name before it maps
 * their Arena ids, so the by-Arena-id address answers 404 for weeks. The first
 * address is tested with an `Image` (the browser shares that request with the
 * background's), and only when a second address exists.
 */
function useArtWithFallback(primary: string | null | undefined, fallback: string | null | undefined): string | null {
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!primary || !fallback || failed === primary) return undefined;
    let live = true;
    const fail = () => {
      if (live) setFailed(primary);
    };
    const probe = new Image();
    // A request that neither loads nor errors (Scryfall's silent 503) counts as failed.
    const timer = window.setTimeout(fail, ART_LOAD_TIMEOUT_MS);
    probe.onload = () => window.clearTimeout(timer);
    probe.onerror = () => {
      window.clearTimeout(timer);
      fail();
    };
    probe.src = primary;
    return () => {
      live = false;
      window.clearTimeout(timer);
      probe.onload = null;
      probe.onerror = null;
    };
  }, [primary, fallback, failed]);
  if (!primary) return fallback ?? null;
  return failed === primary && fallback ? fallback : primary;
}

/** A card's art as a background layer, with the second address when the first fails. Nothing without an address. */
export function ArtLayer({
  className,
  primary,
  fallback,
  role,
  label,
  previewCard,
}: {
  className: string;
  primary: string | null | undefined;
  fallback?: string | null;
  role?: AriaRole;
  /** The layer's accessible name; without one it is hidden from assistive technology. */
  label?: string;
  /** Only the visible banner artwork opens a card preview. */
  previewCard?: string | null;
}) {
  const url = useArtWithFallback(primary, fallback);
  if (!url) return null;
  const style = { backgroundImage: `url(${url})` };
  if (previewCard) {
    return (
      <CardLink
        previewOnly
        cardName={previewCard}
        className={className}
        style={style}
        tabIndex={0}
        role="img"
        aria-label={`Preview ${formatCardName(previewCard)}`}
      >
        {''}
      </CardLink>
    );
  }
  return (
    <div
      aria-hidden={label ? undefined : 'true'}
      aria-label={label}
      className={className}
      role={role}
      style={style}
    />
  );
}
