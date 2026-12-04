/**
 * A card's picture for the game page, the Review page and the AI Coach. The
 * tracker sends the local cards.scryfall.io urls it knows (no request); the
 * cards it does not know are asked of Scryfall together, one request for
 * every picture on the page (`cardImageBatch.ts`), and remembered by this
 * browser (`cardImageStore.ts`: localStorage, 30 days), so a card is looked up
 * once, not on every visit. A card the batch does not find gets the single
 * lookup by name it always had; one Scryfall cannot find is drawn as its name.
 */
import { resetCardImageBatch } from '../cardImageBatch';
import { clearRememberedImages } from '../cardImageStore';
import { useBatchedCardImage } from '../useBatchedCardImage';

export type CardImageVersion = 'art_crop' | 'normal';

export { scryfallNamedUrl } from '../cardImageBatch';

/** The image url to draw: the local one, else Scryfall's (once found), else null. */
export function useCardImage(
  name: string | null,
  local: string | null | undefined,
  version: CardImageVersion,
): string | null {
  return useBatchedCardImage({ name, size: version }, { local });
}

/** Test hook. */
export function resetCardImages(): void {
  resetCardImageBatch();
  clearRememberedImages();
}
