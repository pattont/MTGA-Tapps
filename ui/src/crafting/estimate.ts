import type { PlayerInventory } from '../api';
import type { ParsedDeckImport } from '../deckFinderImport';
import { frontFaceName } from '../manaCosts';

export const tiers = ['common', 'uncommon', 'rare', 'mythic'] as const;
type Tier = typeof tiers[number];
type Facts = { rarities: Record<string, Tier>; inventory: PlayerInventory | null };

function key(name: string) {
  return frontFaceName(name).normalize('NFC').toLowerCase().replace(/^a-/, '').replaceAll('’', "'");
}

export function collection(text: string) {
  const data = JSON.parse(text);
  if (!Array.isArray(data?.cards) || !data.cards.length || typeof data.export_date !== 'string'
    || !Number.isFinite(Date.parse(data.export_date))) throw new Error('Invalid export');
  const owned = new Map<string, number>();
  for (const card of data.cards) {
    if (typeof card?.name !== 'string' || !card.name.trim() || !Number.isSafeInteger(card.count) || card.count < 0) {
      throw new Error('Invalid card');
    }
    // Tapps exports have already folded rebalanced pairs. Combine printings.
    const id = key(card.name);
    owned.set(id, (owned.get(id) ?? 0) + card.count);
  }
  return { owned, date: data.export_date as string };
}

export function withFacts(cards: ReturnType<typeof collection>, facts: Facts) {
  const rarity = new Map<string, Tier>();
  for (const [name, tier] of Object.entries(facts.rarities)) {
    const previous = rarity.get(key(name));
    if (!previous || tiers.indexOf(tier) < tiers.indexOf(previous)) rarity.set(key(name), tier);
  }
  return { ...cards, rarity, inventory: facts.inventory };
}

export function estimate(deck: ParsedDeckImport, snapshot: ReturnType<typeof withFacts>) {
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
  const missing = [];
  const needed = { common: 0, uncommon: 0, rare: 0, mythic: 0 };
  let total = 0;
  let short = 0;
  for (const [id, { name, count }] of required) {
    total += count;
    const copies = count - (snapshot.owned.get(id) ?? 0);
    if (copies <= 0) continue;
    short += copies;
    const tier = snapshot.rarity.get(id);
    if (tier) needed[tier] += copies;
    missing.push({ name, copies, tier });
  }
  const costs = tiers.map((tier) => ({
    tier, needed: needed[tier], available: snapshot.inventory?.[`wc_${tier}`] ?? null,
  }));
  const message = !short ? 'No missing copies'
    : missing.some((card) => !card.tier) ? 'Some rarities are unknown'
    : costs.some((c) => c.needed && c.available === null) ? 'Wildcard balance unavailable'
    : costs.some((c) => c.needed > (c.available ?? 0)) ? 'More wildcards needed'
    : 'Within your wildcard balance';
  return { total, owned: total - short, missing, costs, message };
}
