import { useEffect, useState } from 'react';
import { type CardImageAsk, rememberedCardImage, requestCardImage } from './cardImageBatch';

/**
 * A card picture's address for a list of pictures drawn at once: `local` (an
 * address the tracker sent) first, then one this browser remembers, then the
 * page's batched Scryfall answer once it arrives. `fallback` is drawn when
 * the batch could not give one (not found, or Scryfall unreachable); null
 * while the answer is on its way.
 */
export function useBatchedCardImage(
  ask: CardImageAsk,
  { local, fallback }: { local?: string | null; fallback?: string | null } = {},
): string | null {
  const { name, print, size, single } = ask;
  const key = `${size}|${print ?? ''}|${name ?? ''}|${single === false ? 0 : 1}`;
  const remembered = local ? null : rememberedCardImage({ name, print, size });
  const [answer, setAnswer] = useState<{ key: string; url: string | null } | null>(null);
  const wanted = !local && !remembered && Boolean(name || print);
  useEffect(() => {
    if (!wanted) return undefined;
    let cancelled = false;
    void requestCardImage({ name, print, size, single }).then((url) => {
      if (!cancelled) setAnswer({ key, url });
    });
    return () => {
      cancelled = true;
    };
  }, [wanted, key, name, print, size, single]);
  if (local) return local;
  if (remembered) return remembered;
  if (answer && answer.key === key) return answer.url ?? fallback ?? null;
  return wanted ? null : (fallback ?? null);
}
