import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CartLine } from './paperDeck';
import { AFFILIATE, PAPER_VENDORS, affiliateDisclosure, openVendorRequest, selectableVendor, vendorById } from './paperVendors';

const lines: CartLine[] = [
  { name: 'Fable of the Mirror-Breaker // Reflection of Kiki-Jiki', quantity: 4, set: 'NEO', collector_number: '141' },
  { name: 'Lightning Bolt', quantity: 2, set: null, collector_number: null },
];

const request = (id: string, setCodes = false) => vendorById(id)!.buildRequest(lines, { setCodes });
const link = (id: string, setCodes = false) => {
  const built = request(id, setCodes);
  if (built.kind !== 'link') throw new Error('expected a link');
  return new URL(built.url);
};

const shippedAffiliate = { ...AFFILIATE };

afterEach(() => {
  Object.assign(AFFILIATE, shippedAffiliate);
  vi.unstubAllGlobals();
});

/** Mana Pool's add-deck encoding: URL-safe base64, no padding. */
const decodeDeck = (value: string) => {
  const standard = value.replace(/-/gu, '+').replace(/_/gu, '/');
  const bytes = Uint8Array.from(atob(standard), (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

describe('paper store requests', () => {
  it('lists every store once, alphabetically, with its bundled icon', () => {
    // StarCityGames is left out until it can be priced and has an affiliate answer.
    expect(PAPER_VENDORS.map((vendor) => vendor.name)).toEqual(['Card Kingdom', 'Mana Pool', 'TCGplayer']);
    expect(PAPER_VENDORS.filter((vendor) => vendor.comingSoon)).toEqual([]);
    expect(selectableVendor('starcitygames')).toBeUndefined();
    expect(selectableVendor('tcgplayer')?.id).toBe('tcgplayer');
    PAPER_VENDORS.forEach((vendor) => expect(vendor.icon).toMatch(/\/stores\/[a-z]+\.(png|ico)$/u));
  });

  it('builds TCGplayer Mass Entry inside the shipped Impact link, and plain when it is cleared', () => {
    const massEntry = (url: URL) => {
      expect(url.origin + url.pathname).toBe('https://partner.tcgplayer.com/c/7992527/1780961/21018');
      expect(url.searchParams.get('subId1')).toBe('tappstracker');
      return new URL(url.searchParams.get('u')!);
    };
    const target = massEntry(link('tcgplayer'));
    expect(target.origin + target.pathname).toBe('https://www.tcgplayer.com/massentry');
    expect(target.searchParams.get('productline')).toBe('Magic');
    expect(target.searchParams.get('c')).toBe('4 Fable of the Mirror-Breaker||2 Lightning Bolt');
    expect(massEntry(link('tcgplayer', true)).searchParams.get('c')).toBe('4 Fable of the Mirror-Breaker [NEO] 141||2 Lightning Bolt');

    // A name with & or , must survive Impact decoding `u` once.
    const minsc = vendorById('tcgplayer')!.buildRequest(
      [{ name: 'Minsc & Boo, Timeless Heroes', quantity: 1, set: null, collector_number: null }],
      { setCodes: false },
    );
    if (minsc.kind !== 'link') throw new Error('expected a link');
    expect(massEntry(new URL(minsc.url)).searchParams.get('c')).toBe('1 Minsc & Boo, Timeless Heroes');

    AFFILIATE.tcgplayer = '';
    const plain = link('tcgplayer');
    expect(plain.origin + plain.pathname).toBe('https://www.tcgplayer.com/massentry');
    expect(plain.searchParams.get('c')).toBe('4 Fable of the Mirror-Breaker||2 Lightning Bolt');
  });

  it('builds Card Kingdom and Mana Pool links, adding partner codes only when set', () => {
    expect(AFFILIATE.cardkingdom).toBe('tappstracker');
    AFFILIATE.cardkingdom = '';
    const plain = link('cardkingdom');
    expect(plain.origin + plain.pathname).toBe('https://www.cardkingdom.com/builder');
    // Card Kingdom requires CRLF between cards and documents %20 for spaces.
    expect(plain.search).toBe('?c=4%20Fable%20of%20the%20Mirror-Breaker%0D%0A2%20Lightning%20Bolt');
    expect(plain.searchParams.get('c')).toBe('4 Fable of the Mirror-Breaker\r\n2 Lightning Bolt');
    expect(plain.searchParams.has('partner')).toBe(false);
    AFFILIATE.cardkingdom = 'tapps';
    const tracked = link('cardkingdom');
    expect(Object.fromEntries(tracked.searchParams)).toEqual({
      partner: 'tapps',
      partner_args: 'tappstracker',
      utm_source: 'tappstracker',
      utm_medium: 'affiliate',
      utm_campaign: 'tappstracker',
      c: '4 Fable of the Mirror-Breaker\r\n2 Lightning Bolt',
    });
    expect(tracked.search).not.toContain('+');

    const pool = link('manapool');
    expect(pool.origin + pool.pathname).toBe('https://manapool.com/add-deck');
    expect(decodeDeck(pool.searchParams.get('deck')!)).toBe('4 Fable of the Mirror-Breaker\n2 Lightning Bolt');
    // The shipped referral code rides along as `ref`, after the deck.
    expect([...pool.searchParams.keys()]).toEqual(['deck', 'ref']);
    expect(pool.searchParams.get('ref')).toBe('tappstracker');
    AFFILIATE.manapool = '';
    expect(link('manapool').searchParams.has('ref')).toBe(false);
  });

  it('encodes Mana Pool decks the way its affiliate instructions show', () => {
    const deck = (cards: CartLine[]) => {
      const built = vendorById('manapool')!.buildRequest(cards, { setCodes: false });
      if (built.kind !== 'link') throw new Error('expected a link');
      return new URL(built.url).searchParams.get('deck');
    };
    const card = (name: string, quantity: number): CartLine => ({ name, quantity, set: null, collector_number: null });
    // Their example: "4 Plains [M20] 261" -> deck=NCBQbGFpbnMgW00yMF0gMjYx (a plain name here).
    expect(deck([card('Plains [M20] 261', 4)])).toBe('NCBQbGFpbnMgW00yMF0gMjYx');
    // Standard base64 would be ...YWw/CjQg...IEJvbHQ= : "/" becomes "_" and padding goes.
    expect(deck([card('Question Elemental?', 1), card('Lightning Bolt', 4)])).toBe(
      'MSBRdWVzdGlvbiBFbGVtZW50YWw_CjQgTGlnaHRuaW5nIEJvbHQ',
    );
    // Non-ASCII names survive as UTF-8.
    expect(decodeDeck(deck([card('Jötun Grunt', 2)])!)).toBe('2 Jötun Grunt');
  });

  it('copies the list, then opens stores that cannot take it in a link', async () => {
    const order: string[] = [];
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async (text: string) => { order.push(`copy:${text}`); }) } });
    const open = vi.spyOn(window, 'open').mockImplementation((url) => { order.push(`open:${String(url)}`); return null; });

    const built = { kind: 'copy' as const, url: 'https://starcitygames.com/shop/deck-builder/', text: '4 Fable of the Mirror-Breaker\n2 Lightning Bolt' };
    expect(await openVendorRequest(built)).toEqual({ copied: true });
    expect(order).toEqual([
      'copy:4 Fable of the Mirror-Breaker\n2 Lightning Bolt',
      'open:https://starcitygames.com/shop/deck-builder/',
    ]);
    expect(await openVendorRequest(request('tcgplayer'))).toEqual({ copied: null });
    expect(open).toHaveBeenCalledTimes(2);
    open.mockRestore();
  });

  it('names every store with an affiliate code in the commission note', () => {
    expect(affiliateDisclosure()).toBe(
      'Tapps Tracker is an affiliate of Card Kingdom, Mana Pool and TCGplayer. Buying through any of them earns a small commission at no cost to you, which helps pay for Tapps Tracker’s development.',
    );
    AFFILIATE.cardkingdom = '';
    AFFILIATE.manapool = '';
    expect(affiliateDisclosure()).toBe(
      'Tapps Tracker is an affiliate of TCGplayer. Buying through it earns a small commission at no cost to you, which helps pay for Tapps Tracker’s development.',
    );
    AFFILIATE.tcgplayer = '';
    expect(affiliateDisclosure()).toBeNull();
  });
});
