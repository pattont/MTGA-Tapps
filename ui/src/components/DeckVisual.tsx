import { useEffect, useRef, useState } from 'react';
import type { DeckVisual as DeckVisualData } from '../api';
import { formatCardName } from '../format';
import { usePageVisible } from '../usePageVisible';

interface DeckVisualProps {
  deckName: string;
  visual: DeckVisualData;
  /** 'large' renders the hero-sized art used on the deck detail header. */
  size?: 'normal' | 'large';
}

const typeClass: Record<string, string> = {
  Land: 'deck-visual-land',
  Creature: 'deck-visual-creature',
  Instant: 'deck-visual-instant',
  Sorcery: 'deck-visual-sorcery',
  Artifact: 'deck-visual-artifact',
  Enchantment: 'deck-visual-enchantment',
  Planeswalker: 'deck-visual-planeswalker',
};

/** An art request that has neither loaded nor errored by then is treated as
    failed and the next source is tried. Scryfall can answer an image URL
    with a 503 that Chrome never reports as an error, leaving a blank tile. */
export const ART_LOAD_TIMEOUT_MS = 6000;
export const ART_RETRY_MS = 60_000;

export function DeckVisual(props: DeckVisualProps) {
  const sources = [props.visual.image_url, props.visual.image_fallback_url].filter(
    (url): url is string => Boolean(url),
  );
  return <DeckTile key={sources.join('|')} {...props} sources={sources} />;
}

function DeckTile({ deckName, visual, size = 'normal', sources }: DeckVisualProps & { sources: string[] }) {
  const tile = useRef<HTMLDivElement>(null);
  const visible = usePageVisible();
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  const [attempt, setAttempt] = useState({ index: 0, retried: false });
  const [loaded, setLoaded] = useState(false);
  const src = sources[attempt.index];
  const finished = loaded || !sources.length || (!src && attempt.retried);

  // Native lazy loading can defer the request indefinitely below the fold.
  // Keep the image mounted, but only time it while the tile is near the screen.
  useEffect(() => {
    if (finished || !tile.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      rootMargin: '300px',
    });
    observer.observe(tile.current);
    return () => observer.disconnect();
  }, [finished]);

  useEffect(() => {
    if (finished || !visible || !near) return;
    // After both addresses fail, allow one more pass for a transient outage.
    const timer = window.setTimeout(() => {
      setAttempt(src ? { ...attempt, index: attempt.index + 1 } : { index: 0, retried: true });
    }, src ? ART_LOAD_TIMEOUT_MS : ART_RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [attempt, finished, near, src, visible]);

  const typeCategory = visual.type_category || 'Other';
  const className = typeClass[typeCategory] ?? 'deck-visual-other';
  const visualName = visual.card_name ? formatCardName(visual.card_name) : deckName;
  const sizeClass = size === 'large' ? ' deck-visual-large' : '';
  return (
    <div ref={tile} className={`deck-visual ${className}${sizeClass}`} aria-label={`${deckName} deck visual`}>
      <div className={loaded ? 'deck-visual-frame deck-visual-frame-covered' : 'deck-visual-frame'} aria-hidden={loaded ? 'true' : undefined}>
        <span className="deck-visual-type">{typeCategory}</span>
        <strong>{visualName}</strong>
      </div>
      {src ? (
        <img
          key={src}
          className={loaded ? 'deck-visual-art deck-visual-art-loaded' : 'deck-visual-art'}
          src={src}
          alt={visualName}
          loading="lazy"
          onLoad={() => setLoaded(true)}
          onError={() => setAttempt({ ...attempt, index: attempt.index + 1 })}
        />
      ) : null}
    </div>
  );
}
