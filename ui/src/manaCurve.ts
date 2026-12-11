/**
 * A deck's mana curve: the one rule behind the deck page's Mana Curve section,
 * the deck report's deck list page and the game report's curve line, so they
 * can never disagree. Pure: no React, no fetching.
 *
 * Counted: the main deck with its commander(s), the sideboard left out.
 * Lands are counted apart; every other card goes on the curve by its mana
 * value (0 to 6, then 7+), copies counted, split into creatures and other
 * spells. A card whose cost is not known is left out of the curve, the
 * average and the colors, and reported. A two-faced card uses its front
 * face's cost (the mana maps already give its value that way).
 */
import { frontFaceName, manaCostSymbols } from './manaCosts';
import { stackType } from './gameDeck';

/** One deck line: a decklist row, a game's deck card or a deck report card. */
export interface CurveCard {
  display_name: string;
  quantity: number;
  type_category?: string | null;
  /** `deck`, `commander` or `sideboard`; missing reads as the main deck. */
  deck_zone?: string | null;
}

/** A card's printed cost: "{2}{G}" and its mana value. */
export interface CurveCost {
  mana_cost?: string | null;
  mana_value?: number | null;
}

export type CurveCostOf = (name: string) => CurveCost | null | undefined;

export type ManaColor = 'W' | 'U' | 'B' | 'R' | 'G';

export const MANA_COLORS: ManaColor[] = ['W', 'U', 'B', 'R', 'G'];

export const MANA_COLOR_NAMES: Record<ManaColor, string> = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
};

/** One card on a column: "4 Llanowar Elves". */
export interface CurveCardLine {
  /** The card's name as the deck holds it (for a link or a preview). */
  name: string;
  /** Its front face. */
  face: string;
  quantity: number;
  creature: boolean;
  /** Its front face's printed cost, "{1}{G}"; "" when the card table has a value but no cost. */
  cost: string;
  /** "4 Llanowar Elves". */
  text: string;
}

export interface CurveBucket {
  /** "0" to "6", then "7+". */
  label: string;
  /** 0 to 7; 7 holds every mana value of 7 or more. */
  value: number;
  count: number;
  creatures: number;
  other: number;
  /** Creatures first, then other spells, each by copies then name. */
  cards: CurveCardLine[];
}

export interface CurveColor {
  color: ManaColor;
  name: string;
  /** Colored symbols the nonland cards' costs ask for, copies counted. */
  symbols: number;
  /** Whole-number share; the shares add up to 100. */
  share: number;
}

export interface ManaCurve {
  /** Eight buckets: 0, 1, 2, 3, 4, 5, 6, 7+. */
  buckets: CurveBucket[];
  /** The tallest bucket's count (0 for none). */
  max: number;
  /** Nonland copies on the curve (cost known). */
  nonland: number;
  creatures: number;
  other: number;
  /** Average mana value of the copies on the curve, two decimals; null with none. */
  average: number | null;
  lands: number;
  /** The deck's cards: main deck and commander, copies counted. */
  total: number;
  /** Nonland copies with no known cost, left out of the curve, the average and the colors. */
  unknown: number;
  /** Colors asked for, most first; only colors asked for at all. */
  colors: CurveColor[];
  /** Every colored symbol counted (a hybrid counts once a color). */
  symbols: number;
}

export const CURVE_LABELS = ['0', '1', '2', '3', '4', '5', '6', '7+'];

const isCreature = (type: string | null | undefined) =>
  String(type ?? '')
    .split(',')
    .some((part) => part.trim() === 'Creature');

const byCopiesThenName = (a: CurveCardLine, b: CurveCardLine) =>
  Number(b.creature) - Number(a.creature) || b.quantity - a.quantity || a.face.localeCompare(b.face);

/** The front face's cost of "{1}{R} // {1}{U}" (a split card's joined cost). */
function frontCost(cost: string | null | undefined): string {
  return String(cost ?? '').split('//')[0].trim();
}

/** The colors one cost asks for: {G/W} counts once for G and once for W; generic, X, {C} and {S} none. */
export function colorSymbols(cost: string | null | undefined): Record<ManaColor, number> {
  const counts: Record<ManaColor, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  for (const symbol of manaCostSymbols(frontCost(cost))) {
    const parts = new Set(symbol.slice(1, -1).toUpperCase().split('/'));
    for (const part of parts) {
      if ((MANA_COLORS as string[]).includes(part)) counts[part as ManaColor] += 1;
    }
  }
  return counts;
}

/** Whole-number shares adding up to 100 (largest remainder; a tie goes to the color first in WUBRG). */
function shares(counts: number[]): number[] {
  const total = counts.reduce((sum, value) => sum + value, 0);
  if (!total) return counts.map(() => 0);
  const exact = counts.map((value) => (100 * value) / total);
  const out = exact.map(Math.floor);
  let left = 100 - out.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .filter((entry) => counts[entry.index] > 0)
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const entry of order) {
    if (left <= 0) break;
    out[entry.index] += 1;
    left -= 1;
  }
  return out;
}

/** The curve of a deck's cards, with costs from `costOf` (by the card's name as given). */
export function manaCurve(cards: CurveCard[], costOf: CurveCostOf): ManaCurve {
  const buckets: CurveBucket[] = CURVE_LABELS.map((label, value) => ({ label, value, count: 0, creatures: 0, other: 0, cards: [] }));
  const colorCounts: Record<ManaColor, number> = { W: 0, U: 0, B: 0, R: 0, G: 0 };
  let total = 0;
  let lands = 0;
  let unknown = 0;
  let valueSum = 0;
  for (const card of cards) {
    const quantity = Number(card.quantity) || 0;
    if (quantity <= 0 || !card.display_name || card.deck_zone === 'sideboard') continue;
    total += quantity;
    if (stackType(card.type_category) === 'Land') {
      lands += quantity;
      continue;
    }
    const cost = costOf(card.display_name);
    const value = cost?.mana_value;
    if (value === null || value === undefined || !Number.isFinite(Number(value))) {
      unknown += quantity;
      continue;
    }
    const bucket = buckets[Math.min(7, Math.max(0, Math.floor(Number(value))))];
    const creature = isCreature(card.type_category);
    const face = frontFaceName(card.display_name);
    bucket.count += quantity;
    if (creature) bucket.creatures += quantity;
    else bucket.other += quantity;
    bucket.cards.push({ name: card.display_name, face, quantity, creature, cost: frontCost(cost?.mana_cost), text: `${quantity} ${face}` });
    valueSum += Number(value) * quantity;
    const symbols = colorSymbols(cost?.mana_cost);
    for (const color of MANA_COLORS) colorCounts[color] += symbols[color] * quantity;
  }
  for (const bucket of buckets) bucket.cards.sort(byCopiesThenName);
  const nonland = buckets.reduce((sum, bucket) => sum + bucket.count, 0);
  const counts = MANA_COLORS.map((color) => colorCounts[color]);
  const shared = shares(counts);
  const colors = MANA_COLORS.map((color, index) => ({ color, name: MANA_COLOR_NAMES[color], symbols: counts[index], share: shared[index] }))
    .filter((entry) => entry.symbols > 0)
    .sort((a, b) => b.symbols - a.symbols || MANA_COLORS.indexOf(a.color) - MANA_COLORS.indexOf(b.color));
  return {
    buckets,
    max: Math.max(0, ...buckets.map((bucket) => bucket.count)),
    nonland,
    creatures: buckets.reduce((sum, bucket) => sum + bucket.creatures, 0),
    other: buckets.reduce((sum, bucket) => sum + bucket.other, 0),
    average: nonland ? Math.round((100 * valueSum) / nonland) / 100 : null,
    lands,
    total,
    unknown,
    colors,
    symbols: counts.reduce((sum, value) => sum + value, 0),
  };
}

/** Step sizes the chart's count axis may use, smallest first. */
const AXIS_STEPS = [1, 2, 4, 5, 10, 20, 25, 50, 100];

export interface CurveAxis {
  /** The value at the top of the chart: the first tick at or above the tallest bucket. */
  top: number;
  /** Tick values from 0 up to `top`. */
  ticks: number[];
}

/**
 * The chart's count axis for a tallest bucket of `max` cards: whole-number
 * ticks from 0, at most five steps, the smallest step that fits (11 → 0, 4,
 * 8, 12). An empty curve still gets 0 and 1, so the chart keeps its frame.
 */
export function curveAxis(max: number): CurveAxis {
  const tallest = Math.max(1, Math.ceil(max));
  const step = AXIS_STEPS.find((size) => Math.ceil(tallest / size) <= 5) ?? Math.ceil(tallest / 5);
  const steps = Math.ceil(tallest / step);
  return { top: steps * step, ticks: Array.from({ length: steps + 1 }, (_, index) => index * step) };
}

/** "2.17"; null with nothing on the curve. */
export function averageText(curve: ManaCurve): string | null {
  return curve.average === null ? null : curve.average.toFixed(2);
}

/** "2 cards with no known cost are left out"; null when every cost is known. */
export function unknownText(curve: ManaCurve): string | null {
  if (!curve.unknown) return null;
  return `${curve.unknown} ${curve.unknown === 1 ? 'card with no known cost is' : 'cards with no known cost are'} left out`;
}

/** A bucket's mana value in words: "1 mana", "7 or more mana". */
export function bucketWords(bucket: CurveBucket): string {
  return bucket.value === 7 ? '7 or more mana' : `${bucket.value} mana`;
}

/** The chart's text alternative for one bucket: "1 mana: 11 cards (4 creatures, 7 other)". */
export function bucketSummary(bucket: CurveBucket): string {
  if (!bucket.count) return `${bucketWords(bucket)}: no cards`;
  const cards = `${bucket.count} ${bucket.count === 1 ? 'card' : 'cards'}`;
  const creatures = `${bucket.creatures} ${bucket.creatures === 1 ? 'creature' : 'creatures'}`;
  return `${bucketWords(bucket)}: ${cards} (${creatures}, ${bucket.other} other)`;
}

/** "21 symbols · 51%". */
export function colorText(color: CurveColor): string {
  return `${color.symbols} ${color.symbols === 1 ? 'symbol' : 'symbols'} · ${color.share}%`;
}

/**
 * The game report's one line: "Curve: 1 ×11 · 2 ×11 · 3 ×11 · 4 ×3 · average
 * 2.17 · 24 lands of 60" (empty buckets left out); null with nothing on the curve.
 */
export function curveLine(curve: ManaCurve): string | null {
  if (!curve.nonland || curve.average === null) return null;
  const parts = curve.buckets.filter((bucket) => bucket.count > 0).map((bucket) => `${bucket.label} ×${bucket.count}`);
  parts.push(`average ${curve.average.toFixed(2)}`);
  parts.push(`${curve.lands} ${curve.lands === 1 ? 'land' : 'lands'} of ${curve.total}`);
  if (curve.unknown) parts.push(`${curve.unknown} with no known cost`);
  return `Curve: ${parts.join(' · ')}`;
}

/**
 * Costs from a payload's `card_mana` map (name → {mana_cost, mana_value}):
 * the exact name, then any case, then the front face.
 */
export function cardManaCostOf(map: Record<string, { mana_cost: string; mana_value: number }> | null | undefined): CurveCostOf {
  const byKey = new Map<string, CurveCost>();
  for (const [name, entry] of Object.entries(map ?? {})) {
    if (!entry || typeof entry.mana_value !== 'number') continue;
    const cost = { mana_cost: entry.mana_cost, mana_value: entry.mana_value };
    if (!byKey.has(name.toLowerCase())) byKey.set(name.toLowerCase(), cost);
    const face = frontFaceName(name).toLowerCase();
    if (!byKey.has(face)) byKey.set(face, cost);
  }
  return (name: string) =>
    map?.[name] && typeof map[name].mana_value === 'number'
      ? { mana_cost: map[name].mana_cost, mana_value: map[name].mana_value }
      : (byKey.get(name.toLowerCase()) ?? byKey.get(frontFaceName(name).toLowerCase()) ?? null);
}
