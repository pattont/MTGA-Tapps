/**
 * A card's picture for the AI Coach section. The tracker sends the
 * local cards.scryfall.io urls it knows (no request); for a card it does not
 * know, one Scryfall lookup by name finds the CDN url (spaced through the
 * dashboard's Scryfall queue, as the replay does) and is remembered by this
 * browser (`cardImageStore.ts`: localStorage, 30 days), so a card is looked up
 * once, not on every visit. A card Scryfall cannot find is drawn as its name.
 */
import { useEffect, useState } from 'react';
import { frontFaceName } from '../manaCosts';
import { scryfallResolver } from '../replay/images';
import { clearRememberedImages, rememberImage, rememberedImage } from './cardImageStore';

export type CardImageVersion = 'art_crop' | 'normal';

const lookups = new Map<string, Promise<string | null>>();

export function scryfallNamedUrl(name: string, version: CardImageVersion): string {
  const params = new URLSearchParams({ exact: frontFaceName(name), format: 'image', version });
  return `https://api.scryfall.com/cards/named?${params.toString()}`;
}

function lookupKey(name: string, version: CardImageVersion): string {
  return `${version}|${frontFaceName(name).toLowerCase()}`;
}

function lookUp(name: string, version: CardImageVersion): Promise<string | null> {
  const key = lookupKey(name, version);
  let found = lookups.get(key);
  if (!found) {
    const remembered = rememberedImage(key);
    found = remembered
      ? Promise.resolve(remembered)
      : scryfallResolver()(scryfallNamedUrl(name, version)).then(
          (url) => {
            rememberImage(key, url);
            return url;
          },
          () => {
            // Not found, or Scryfall unreachable: try again on a later visit.
            lookups.delete(key);
            return null;
          },
        );
    lookups.set(key, found);
  }
  return found;
}

/** The image url to draw: the local one, else Scryfall's (once found), else null. */
export function useCardImage(
  name: string | null,
  local: string | null | undefined,
  version: CardImageVersion,
): string | null {
  const [found, setFound] = useState<{ key: string; url: string | null } | null>(null);
  const key = name ? `${version}|${name}` : '';
  useEffect(() => {
    if (!name || local) return undefined;
    let cancelled = false;
    void lookUp(name, version).then((url) => {
      if (!cancelled) setFound({ key: `${version}|${name}`, url });
    });
    return () => {
      cancelled = true;
    };
  }, [name, local, version]);
  if (local) return local;
  if (found && found.key === key) return found.url;
  // An address this browser already found is drawn at once, with no name tile first.
  return name ? rememberedImage(lookupKey(name, version)) : null;
}

/** Test hook. */
export function resetCardImages(): void {
  lookups.clear();
  clearRememberedImages();
}
