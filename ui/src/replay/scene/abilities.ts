import type { CardPlacement } from '../layout';
import type { ReplayCard } from '../types';

// Mana's bundled ability glyphs, in display order. Canvas and DOM use the
// same characters so the exported video needs no external image requests.
export const ABILITY_GLYPHS = {
  flying: '\ue952',
  hexproof: '\ue954',
  indestructible: '\ue95a',
  reach: '\ue960',
  'double strike': '\ue94d',
  'first strike': '\ue950',
  deathtouch: '\ue94b',
  lifelink: '\uea4b',
  trample: '\ue964',
  vigilance: '\ue968',
  menace: '\ue95d',
  ward: '\ue992',
  haste: '\ue953',
  defender: '\ue94c',
};

export type Ability = keyof typeof ABILITY_GLYPHS;
export const ABILITY_COLORS: Record<Ability, string> = {
  flying: '#75d7ff',
  hexproof: '#52ebcd',
  indestructible: '#c5a4ff',
  reach: '#abed7e',
  'double strike': '#ffac65',
  'first strike': '#ffe8a3',
  deathtouch: '#beef54',
  lifelink: '#ff92bc',
  trample: '#69e596',
  vigilance: '#ffda60',
  menace: '#fc8aff',
  ward: '#9eafff',
  haste: '#ff8076',
  defender: '#c9d9e9',
};

export function iconWidth(count: number): number {
  return count > 3 ? 11 : 15;
}
const order = Object.keys(ABILITY_GLYPHS) as Ability[];

/** Fall back to printed keywords, attachments and counters without a snapshot. */
export function creatureAbilities(p: CardPlacement, card: ReplayCard | undefined): Ability[] {
  if (!p.faceUp || p.zone !== 'battlefield' || p.row !== 'creatures' || p.removed || p.stackedUnder) return [];
  const active = p.abilities;
  if (active) return order.filter(name => active.includes(name));
  const known = new Set(card?.keywords);
  for (const item of p.under) {
    for (const name of item.grants ?? []) known.add(name);
  }
  for (const [name, count] of Object.entries(p.counters)) {
    if (count > 0) known.add(name.toLowerCase());
  }
  return order.filter(name => known.has(name));
}

// Keep the row inside a typical unzoomed card. Hover always lists every ability.
export function abilityIcons(abilities: readonly Ability[]) {
  const icons = abilities.slice(0, 3).map(name => ({ glyph: ABILITY_GLYPHS[name], color: ABILITY_COLORS[name] }));
  if (abilities.length > 3) icons.push({ glyph: `+${abilities.length - 3}`, color: '#f4f8ff' });
  return icons;
}
