/**
 * How the app words what an AI request costs. Every figure is "about": a
 * provider's own bill is what counts. Pure, so the Settings page, the usage
 * dialog and (later) each feature's cost line say it alike.
 */

export interface CostOptions {
  /** Includes any additional attempt the provider adapter can make. */
  atMost?: number | null;
  /** A model on this computer: nothing to pay. */
  local?: boolean;
  /** Google's free tier: a note, never a price. */
  freeTier?: boolean;
}

export const LOCAL_COST_TEXT = 'Local provider · no hosted fee tracked';
export const FREE_TIER_TEXT = 'Free if your Google key has no billing';

/** An amount without "about": "under 0.1¢", "0.4¢", "2¢", "$1.25". */
export function costAmount(usd: number): string {
  if (usd < 0.001) return 'under 0.1¢';
  if (usd < 0.01) return `${(usd * 100).toFixed(1)}¢`;
  if (usd < 1) return `${Math.round(usd * 100)}¢`;
  return `$${usd.toFixed(2)}`;
}

/**
 * "about 2¢", "under 0.1¢" (never "about under"), "about 0.1¢, at most 0.4¢",
 * or for a local model "Local provider · no hosted fee tracked".
 */
export function formatCost(usd: number, options: CostOptions = {}): string {
  if (options.local) return LOCAL_COST_TEXT;
  const amount = costAmount(usd);
  let text = usd < 0.001 ? amount : `about ${amount}`;
  if (options.atMost != null && options.atMost > usd) {
    // A ceiling is rounded up, so "at most" never reads lower than the bill.
    const scale = options.atMost < 0.01 ? 1000 : 100;
    const ceiling = Math.ceil(Number((options.atMost * scale).toPrecision(14))) / scale;
    text += `, at most ${costAmount(ceiling)}`;
  }
  if (options.freeTier) text += ` (${FREE_TIER_TEXT.charAt(0).toLowerCase()}${FREE_TIER_TEXT.slice(1)})`;
  return text;
}

// Show hundredths of a cent so the two options can be compared. Round a ceiling up.
export function matchPrice(usd: number, ceiling = false) {
  if (usd === 0) return '0¢';
  if (!ceiling && usd < 0.0001) return '<0.01¢';
  const scale = usd < 1 ? 100 : 1;
  const value = ceiling ? Math.ceil(Number((usd * scale * 100).toPrecision(14))) / 100 : usd * scale;
  const amount = scale === 100 ? `${value.toFixed(2)}¢` : `$${value.toFixed(2)}`;
  return ceiling ? amount : `≈${amount}`;
}

/** A price per million tokens: "$0.10", "$2.50", "$0.075". */
export function formatPerMillion(usd: number): string {
  if (usd === 0) return '$0';
  if (usd >= 0.1) return `$${usd.toFixed(2)}`;
  return `$${Number(usd.toPrecision(2))}`;
}

const KIND_WORDS: Record<string, [string, string]> = {
  deck_name: ['deck name', 'deck names'],
  game: ['game review', 'game reviews'],
  match: ['match review', 'match reviews'],
  losses: ['losses review', 'losses reviews'],
  sideboard: ['sideboard plan', 'sideboard plans'],
};

function plural(count: number, words: [string, string]): string {
  return `${count.toLocaleString()} ${count === 1 ? words[0] : words[1]}`;
}

export interface UsageMonthLike {
  requests: number;
  by_kind: Record<string, number>;
  cost_usd: number | null;
  unpriced?: number;
  local?: number;
}

/** What the month's requests were: "31 deck names, 7 AI Coach answers". */
export function usageKinds(month: UsageMonthLike): string {
  const deckNames = month.by_kind.deck_name ?? 0;
  const opinions = Object.entries(month.by_kind)
    .filter(([kind]) => kind !== 'deck_name')
    .reduce((total, [, count]) => total + count, 0);
  const parts: string[] = [];
  if (deckNames) parts.push(plural(deckNames, KIND_WORDS.deck_name));
  if (opinions) parts.push(plural(opinions, ['AI Coach answer', 'AI Coach answers']));
  return parts.join(', ');
}

/** The month's total, as Settings → AI shows it: "about 2¢", "Free", "Nothing yet". */
export function usageTotal(month: UsageMonthLike): string {
  if (!month.requests) return 'Nothing yet';
  if (month.cost_usd != null && month.cost_usd > 0) return formatCost(month.cost_usd);
  if (month.local && month.local === month.requests) return 'Free';
  if (month.cost_usd === 0) return 'about 0¢';
  return 'No price found';
}

/** The line under the total: "38 requests: 31 deck names, 7 AI Coach answers". */
export function usageSummary(month: UsageMonthLike): string {
  if (!month.requests) return 'No AI requests this month.';
  const kinds = usageKinds(month);
  const head = `${plural(month.requests, ['request', 'requests'])}${kinds ? `: ${kinds}` : ''}`;
  const notes: string[] = [];
  if (month.local) notes.push(`${month.local.toLocaleString()} local request${month.local===1?'':'s'}`);
  if (month.unpriced) notes.push(`${month.unpriced.toLocaleString()} without a price`);
  return notes.length ? `${head} (${notes.join(', ')})` : head;
}

/** One kind of request, as the usage dialog lists it. */
export function kindLabel(kind: string): string {
  const words = KIND_WORDS[kind];
  if (!words) return kind;
  return words[0].charAt(0).toUpperCase() + words[0].slice(1);
}
