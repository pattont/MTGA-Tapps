/** Deck names as they read in anything shared (posts, the report, file names). */

/**
 * The name without every trailing tag in parentheses: "Gearwright Artifacts
 * (X)" → "Gearwright Artifacts", "Izzet Spells (2) (X)" → "Izzet Spells".
 * May leave nothing ("(X)" → "").
 */
export function withoutTags(name: string | null | undefined): string {
  let out = String(name ?? '').trim();
  while (/\s*\([^()]*\)\s*$/u.test(out)) out = out.replace(/\s*\([^()]*\)\s*$/u, '').trim();
  return out;
}

/** The name to show: without its trailing tags, or as it is when it is nothing but a tag. */
export function cleanDeckName(name: string | null | undefined): string {
  return withoutTags(name) || String(name ?? '').trim();
}
