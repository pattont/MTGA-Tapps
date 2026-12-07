/**
 * Stores the Buy on Paper dialog can hand a deck to. Each one turns the cart
 * into what its bulk-entry page accepts, and the browser opens it in a new
 * tab. Nothing here talks to a store.
 *
 * Formats follow what EDHREC and Cube Cobra send today (see
 * docs/BUY_ON_PAPER.md). StarCityGames publishes no prices, documents no
 * way to prefill its deck builder and has not answered about affiliate links,
 * so its entry is commented out of PAPER_VENDORS. Its copy-and-open handoff
 * stays there for when it can be priced; listed again, it shows as coming soon
 * and can't be chosen.
 *
 * Fill in AFFILIATE once a store approves an account (TCGplayer, Card Kingdom
 * and Mana Pool have): an empty value sends a plain link. The dialog shows one
 * commission disclosure naming every store whose code is set.
 */

import type { CartLine } from './paperDeck';
import type { StorePriceSource } from './storePrices';

export type VendorId = 'tcgplayer' | 'cardkingdom' | 'manapool' | 'starcitygames';

export const AFFILIATE = {
  /**
   * Impact tracking link from the TCGplayer affiliate dashboard, without a
   * query. The Mass Entry URL is passed to it as `u`, and Impact redirects
   * there with its click id added.
   */
  tcgplayer: 'https://partner.tcgplayer.com/c/7992527/1780961/21018',
  /** Card Kingdom partner code (their in-house program), sent as `partner`. */
  cardkingdom: 'tappstracker',
  /** Mana Pool referral code (affiliates.manapool.com), sent as `ref`. */
  manapool: 'tappstracker',
  /** No affiliate program yet. */
  starcitygames: '',
} satisfies Record<VendorId, string>;

/** Shown to the store as the traffic source alongside an affiliate code. */
const SOURCE = 'tappstracker';

export type VendorRequest =
  | { kind: 'link'; url: string }
  | { kind: 'copy'; url: string; text: string };

export interface VendorOptions {
  setCodes: boolean;
}

export interface PaperVendor {
  id: VendorId;
  name: string;
  icon: string;
  /**
   * Where card prices come from: the store's own list via the dashboard,
   * Scryfall (TCGplayer market prices), or null for a store that publishes
   * no prices. Never another store's prices: they'd be wrong for this one.
   */
  priceSource: StorePriceSource | 'tcgplayer' | null;
  /** One line under the store list saying what happens on Buy. */
  note: string;
  /**
   * Listed but not yet usable: no way to price the cart. The dialog shows
   * "Coming soon" and the store can't be chosen.
   */
  comingSoon?: boolean;
  supportsSetCodes: boolean;
  buildRequest: (lines: CartLine[], options: VendorOptions) => VendorRequest;
}

/** Stores take the front face of a double-faced or split card. */
function storeName(name: string): string {
  return name.split(' // ')[0].trim();
}

function plainLines(lines: CartLine[]): string[] {
  return lines.map((line) => `${line.quantity} ${storeName(line.name)}`);
}

/**
 * Card Kingdom's deck builder documents `%20` for spaces and requires CRLF
 * (`%0D%0A`) between cards, so its query is percent-encoded by hand rather
 * than by URLSearchParams, which writes spaces as `+`.
 */
function percentQuery(base: string, params: Record<string, string>): string {
  const query = Object.entries(params)
    .filter(([, value]) => value)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
  return query ? `${base}?${query}` : base;
}

function withQuery(base: string, params: Record<string, string>): string {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

/**
 * UTF-8 text as URL-safe base64 without padding (`-` and `_` for `+` and `/`),
 * which is what Mana Pool's affiliate instructions say add-deck expects.
 */
function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}

const ICON_BASE = `${import.meta.env.BASE_URL}stores/`;

/** Alphabetical, as the dialog lists them. */
export const PAPER_VENDORS: PaperVendor[] = [
  {
    id: 'cardkingdom',
    name: 'Card Kingdom',
    icon: `${ICON_BASE}cardkingdom.png`,
    priceSource: 'cardkingdom',
    note: 'Opens Card Kingdom’s deck builder with your list filled in.',
    supportsSetCodes: false,
    buildRequest(lines) {
      const tracked: Record<string, string> = AFFILIATE.cardkingdom
        ? {
          partner: AFFILIATE.cardkingdom,
          // Tells this app's referrals apart from the partner's other sites.
          partner_args: SOURCE,
          utm_source: SOURCE,
          utm_medium: 'affiliate',
          utm_campaign: SOURCE,
        }
        : {};
      return {
        kind: 'link',
        url: percentQuery('https://www.cardkingdom.com/builder', { ...tracked, c: plainLines(lines).join('\r\n') }),
      };
    },
  },
  {
    id: 'manapool',
    name: 'Mana Pool',
    icon: `${ICON_BASE}manapool.png`,
    priceSource: 'manapool',
    note: 'Opens Mana Pool’s deck import with your list filled in.',
    supportsSetCodes: false,
    buildRequest(lines) {
      return {
        kind: 'link',
        url: withQuery('https://manapool.com/add-deck', {
          deck: base64Url(plainLines(lines).join('\n')),
          ref: AFFILIATE.manapool,
        }),
      };
    },
  },
  // Left out until StarCityGames can be priced and answers about affiliate
  // links. Uncomment to list it again as coming soon.
  // {
  //   id: 'starcitygames',
  //   comingSoon: true,
  //   name: 'StarCityGames',
  //   icon: `${ICON_BASE}starcitygames.png`,
  //   priceSource: null,
  //   note: 'Copies your list and opens the StarCityGames deck builder. Paste it there and choose Get My Deck!',
  //   supportsSetCodes: false,
  //   buildRequest(lines) {
  //     return { kind: 'copy', url: 'https://starcitygames.com/shop/deck-builder/', text: plainLines(lines).join('\n') };
  //   },
  // },
  {
    id: 'tcgplayer',
    name: 'TCGplayer',
    icon: `${ICON_BASE}tcgplayer.ico`,
    priceSource: 'tcgplayer',
    note: 'Opens TCGplayer Mass Entry with your list, where you add it to the cart.',
    supportsSetCodes: true,
    buildRequest(lines, { setCodes }) {
      const entries = lines.map((line) => {
        const base = `${line.quantity} ${storeName(line.name)}`;
        return setCodes && line.set ? `${base} [${line.set}]${line.collector_number ? ` ${line.collector_number}` : ''}` : base;
      });
      // www.tcgplayer.com is Mass Entry's current home (store.tcgplayer.com
      // redirects there). It reads only the list and the product line, and
      // fills its Add to Cart form: no link can add to the cart by itself.
      const massEntry = withQuery('https://www.tcgplayer.com/massentry', { productline: 'Magic', c: entries.join('||') });
      return {
        kind: 'link',
        url: AFFILIATE.tcgplayer ? withQuery(AFFILIATE.tcgplayer, { subId1: SOURCE, u: massEntry }) : massEntry,
      };
    },
  },
];

/** The store a new user starts on. */
export const DEFAULT_VENDOR_ID: VendorId = 'tcgplayer';

export function vendorById(id: string): PaperVendor | undefined {
  return PAPER_VENDORS.find((vendor) => vendor.id === id);
}

/** A store the dialog can switch to: listed and not coming soon. */
export function selectableVendor(id: string): PaperVendor | undefined {
  const vendor = vendorById(id);
  return vendor && !vendor.comingSoon ? vendor : undefined;
}

export function affiliateActive(vendor: PaperVendor): boolean {
  return Boolean(AFFILIATE[vendor.id]);
}

/**
 * The dialog's footer note: names every listed store that sends an affiliate
 * link, so it never claims one that doesn't. Null when none does.
 */
export function affiliateDisclosure(): string | null {
  const names = PAPER_VENDORS.filter(affiliateActive).map((vendor) => vendor.name);
  if (names.length === 0) return null;
  const stores = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const them = names.length === 1 ? 'it' : 'any of them';
  return `Tapps Tracker is an affiliate of ${stores}. Buying through ${them} earns a small commission at no cost to you, which helps pay for Tapps Tracker’s development.`;
}

/**
 * Open the store in a new tab, copying the list first when the store can't
 * take it in the link. Resolves to whether a copy was needed and worked.
 */
export async function openVendorRequest(request: VendorRequest): Promise<{ copied: boolean | null }> {
  let copied: boolean | null = null;
  if (request.kind === 'copy') {
    // Copy before opening: the clipboard needs this page focused, and the
    // click still counts as the user's action for window.open afterwards.
    try {
      await navigator.clipboard.writeText(request.text);
      copied = true;
    } catch {
      copied = false;
    }
  }
  window.open(request.url, '_blank', 'noopener,noreferrer');
  return { copied };
}
