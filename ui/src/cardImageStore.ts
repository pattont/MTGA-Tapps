/**
 * Card picture addresses this browser has already found at Scryfall, kept in
 * localStorage so a card the tracker has no local address for is looked up
 * once, not on every page. One entry per card (by name, or by printing for a
 * caller that asks for one), holding every size the dashboard draws, so one
 * answer serves the game page, the hover preview and art thumbnails.
 *
 * Only cards.scryfall.io addresses are kept, for `MAX_AGE_DAYS`, at most
 * `MAX_ENTRIES` cards (the oldest dropped first). Storage that is missing,
 * full or unreadable just means nothing is remembered.
 */
export const CARD_IMAGE_STORAGE_KEY = 'tapps.cardImages.v2';
/** The first version kept one address per size, keyed `<size>|<name>`; read once into this one. */
export const OLD_CARD_IMAGE_STORAGE_KEY = 'tapps.cardImages.v1';
export const MAX_ENTRIES = 3000;
export const MAX_AGE_DAYS = 30;

export type CardImageSize = 'normal' | 'large' | 'art_crop';
export const CARD_IMAGE_SIZES: readonly CardImageSize[] = ['normal', 'large', 'art_crop'];

/** What is remembered of one card. `wide`: Scryfall draws it sideways (a split card). */
export interface RememberedCard {
  urls: Partial<Record<CardImageSize, string>>;
  wide: boolean;
}

/**
 * Stored form: `u` one address, the others derived from it by swapping the
 * size in its path (`/normal/` → `/art_crop/`); a size that does not follow
 * that pattern is kept in `s`. `w` = wide, `d` = day found (days since 1970).
 */
interface StoredCard {
  u: string;
  s?: Partial<Record<CardImageSize, string>>;
  w?: 1;
  d: number;
}

let memory: Map<string, StoredCard> | null = null;

const today = (now: number) => Math.floor(now / 86_400_000);

const SIZE_IN_PATH = /^https:\/\/cards\.scryfall\.io\/(normal|large|art_crop)\//u;

export function isCardImage(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith('https://cards.scryfall.io/');
}

/** The address of `size` derived from another size's address, or null when it does not follow the pattern. */
export function derive(url: string, size: CardImageSize): string | null {
  const match = SIZE_IN_PATH.exec(url);
  return match ? url.replace(`/${match[1]}/`, `/${size}/`) : null;
}

function readStored(value: unknown, now: number): StoredCard | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { u, s, w, d } = value as Partial<StoredCard>;
  if (!isCardImage(u) || typeof d !== 'number' || today(now) - d > MAX_AGE_DAYS) return null;
  const card: StoredCard = { u, d };
  if (s && typeof s === 'object') {
    const sizes: Partial<Record<CardImageSize, string>> = {};
    for (const size of CARD_IMAGE_SIZES) if (isCardImage(s[size])) sizes[size] = s[size];
    if (Object.keys(sizes).length) card.s = sizes;
  }
  if (w === 1) card.w = 1;
  return card;
}

function readOld(now: number, into: Map<string, StoredCard>): void {
  const raw = window.localStorage.getItem(OLD_CARD_IMAGE_STORAGE_KEY);
  if (!raw) return;
  const parsed: unknown = JSON.parse(raw);
  window.localStorage.removeItem(OLD_CARD_IMAGE_STORAGE_KEY);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
  for (const [oldKey, value] of Object.entries(parsed as Record<string, unknown>)) {
    const match = /^(normal|art_crop)\|(.+)$/u.exec(oldKey);
    if (!match || !Array.isArray(value)) continue;
    const [url, day] = value as [unknown, unknown];
    if (!isCardImage(url) || typeof day !== 'number' || today(now) - day > MAX_AGE_DAYS) continue;
    put(into, nameKey(match[2]), { [match[1]]: url }, false, day);
  }
}

function load(now: number): Map<string, StoredCard> {
  if (memory) return memory;
  memory = new Map();
  try {
    const raw = window.localStorage.getItem(CARD_IMAGE_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        const card = readStored(value, now);
        if (card) memory.set(key, card);
      }
    }
    if (!raw) {
      readOld(now, memory);
      if (memory.size) save(memory);
    }
  } catch {
    // No storage, or not our JSON: start empty.
  }
  return memory;
}

/** The store key of a card by name: its front face, case aside. */
export function nameKey(name: string): string {
  return `n:${name.split(' // ')[0].trim().toLowerCase()}`;
}

/** The store key of a printing (`set/number`). */
export function printKey(print: string): string {
  return `p:${print.trim().toLowerCase()}`;
}

/** What this browser remembers of a card, or null. */
export function rememberedCard(key: string, now = Date.now()): RememberedCard | null {
  const card = load(now).get(key);
  if (!card) return null;
  const urls: Partial<Record<CardImageSize, string>> = {};
  for (const size of CARD_IMAGE_SIZES) {
    const url = card.s?.[size] ?? derive(card.u, size);
    if (url) urls[size] = url;
  }
  return { urls, wide: card.w === 1 };
}

/** The address found earlier for one size of a card, or null. */
export function rememberedImage(key: string, size: CardImageSize, now = Date.now()): string | null {
  return rememberedCard(key, now)?.urls[size] ?? null;
}

function put(
  entries: Map<string, StoredCard>,
  key: string,
  urls: Partial<Record<CardImageSize, string | null | undefined>>,
  wide: boolean | undefined,
  day: number,
): boolean {
  const before = entries.get(key);
  const known: Partial<Record<CardImageSize, string>> = {};
  for (const size of CARD_IMAGE_SIZES) {
    const fresh = urls[size];
    const old = before ? (before.s?.[size] ?? derive(before.u, size)) : null;
    const url = isCardImage(fresh) ? fresh : old;
    if (url) known[size] = url;
  }
  const base = known.normal ?? known.art_crop ?? known.large;
  if (!base) return false;
  const card: StoredCard = { u: base, d: day };
  const special: Partial<Record<CardImageSize, string>> = {};
  for (const size of CARD_IMAGE_SIZES) {
    const url = known[size];
    if (url && derive(base, size) !== url) special[size] = url;
  }
  if (Object.keys(special).length) card.s = special;
  if (wide ?? before?.w === 1) card.w = 1;
  entries.delete(key);
  entries.set(key, card);
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
  return true;
}

/**
 * Keep a card's addresses for later visits, merged with what is already
 * remembered of it. Anything but a cards.scryfall.io address is ignored.
 */
export function rememberCard(
  key: string,
  urls: Partial<Record<CardImageSize, string | null | undefined>>,
  opts: { wide?: boolean; now?: number } = {},
): void {
  rememberCards([{ key, urls, wide: opts.wide }], opts.now);
}

/** `rememberCard` for many cards, written to storage once. */
export function rememberCards(
  cards: { key: string; urls: Partial<Record<CardImageSize, string | null | undefined>>; wide?: boolean }[],
  now = Date.now(),
): void {
  const entries = load(now);
  let changed = false;
  for (const card of cards) changed = put(entries, card.key, card.urls, card.wide, today(now)) || changed;
  if (changed) save(entries);
}

function save(entries: Map<string, StoredCard>): void {
  try {
    window.localStorage.setItem(CARD_IMAGE_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Storage full or unavailable: remembered for this page only.
  }
}

/** Test hook: forget everything, here and in storage. */
export function clearRememberedImages(): void {
  memory = null;
  try {
    window.localStorage.removeItem(CARD_IMAGE_STORAGE_KEY);
    window.localStorage.removeItem(OLD_CARD_IMAGE_STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** Test hook: read storage again on the next call. */
export function reloadRememberedImages(): void {
  memory = null;
}
