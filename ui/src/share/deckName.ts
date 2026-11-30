/** Deck names as they read in shared text. */

/**
 * The name without trailing tags in parentheses: "Kanister Artifacts (X)" →
 * "Kanister Artifacts", "Boros Dragons v2 (X) (2)" → "Boros Dragons v2". A
 * name that is nothing but a tag is kept.
 */
export function cleanDeckName(name: string | null | undefined): string {
  const raw = String(name ?? '').trim();
  let out = raw;
  for (let i = 0; i < 3; i += 1) out = out.replace(/\s*\([^()]*\)\s*$/, '').trim();
  return out || raw;
}
