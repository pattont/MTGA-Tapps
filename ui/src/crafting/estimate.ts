import type { CraftingFacts } from '../api';
import type { ParsedDeckImport } from '../deckFinderImport';
import { frontFaceName } from '../manaCosts';

export const tiers = ['common', 'uncommon', 'rare', 'mythic'] as const;
function key(name: string) {
  return frontFaceName(name).normalize('NFC').toLowerCase().replace(/^a-/, '').replaceAll('’', "'");
}

/** Combine all sections first so an owned copy cannot cover two slots. */
export function estimate(deck: ParsedDeckImport, facts: CraftingFacts) {
  const required = new Map<string, { name: string; count: number }>();
  const sideboard = new Map<string, number>();
  for (const section of deck.sections) {
    if (section.name === 'Maybeboard' || section.name === 'Companion') continue;
    for (const { name, quantity } of section.cards) {
      const id = key(name);
      if (/^(plains|island|swamp|mountain|forest)$/.test(id)) continue;
      required.set(id, { name, count: (required.get(id)?.count ?? 0) + quantity });
      if (section.name === 'Sideboard') sideboard.set(id, (sideboard.get(id) ?? 0) + quantity);
    }
  }
  // Arena also lists a designated companion in the sideboard.
  for (const section of deck.sections.filter((s) => s.name === 'Companion')) {
    for (const { name, quantity } of section.cards) {
      const id = key(name);
      const extra = Math.max(0, quantity - (sideboard.get(id) ?? 0));
      required.set(id, { name, count: (required.get(id)?.count ?? 0) + extra });
    }
  }
  const needed = { common: 0, uncommon: 0, rare: 0, mythic: 0 };
  const unknown: string[] = [];
  const missing = [];
  let total = 0;
  let owned = 0;
  for (const { name, count } of required.values()) {
    const have = Math.min(count, facts.collection?.owned[name] ?? 0);
    total += count;
    owned += have;
    const copies = count - have;
    if (!copies) continue;
    const tier = facts.rarities[name];
    if (tiers.includes(tier)) needed[tier] += copies;
    else unknown.push(name);
    missing.push({ name, copies, tier });
  }
  const costs = tiers.map((tier) => {
    const available = facts.inventory?.[`wc_${tier}`] ?? null;
    // Without ownership data the full price is an upper bound, not a shortage.
    const short = !facts.collection || available == null ? null : Math.max(0, needed[tier] - available);
    return { tier, needed: needed[tier], available, short };
  });
  return { costs, unknown, missing, owned, total };
}
