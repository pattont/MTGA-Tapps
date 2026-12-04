import { useBatchedCardImage } from './useBatchedCardImage';

/** Scryfall art crop for a commander; front face only for MDFC/partner names. */
export function commanderArtUrl(name: string): string {
  const front = name.split(' // ')[0];
  return `https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(front)}&format=image&version=art_crop`;
}

/**
 * A commander's art crop: an address this browser remembers, else the page's
 * batched Scryfall answer (the commanders on a page asked together), else the
 * by-name lookup above when the batch could not give one. Null while the
 * answer is on its way.
 */
export function useCommanderArt(name: string | null | undefined): string | null {
  return useBatchedCardImage(
    { name: name ?? null, size: 'art_crop', single: false },
    { fallback: name ? commanderArtUrl(name) : null },
  );
}
