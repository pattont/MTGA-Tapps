/**
 * Card picture addresses this browser has already found at Scryfall, kept in
 * localStorage so a card the tracker has no local address for is looked up
 * once, not on every page. Only cards.scryfall.io addresses are kept, for
 * `MAX_AGE_DAYS`, at most `MAX_ENTRIES` (the oldest dropped first). Storage
 * that is missing, full or unreadable just means nothing is remembered.
 */
export const CARD_IMAGE_STORAGE_KEY = 'tapps.cardImages.v1';
export const MAX_ENTRIES = 3000;
export const MAX_AGE_DAYS = 30;

/** key -> [address, day found (days since 1970)] in the order found. */
type Stored = Record<string, [string, number]>;

let memory: Map<string, [string, number]> | null = null;

const today = (now: number) => Math.floor(now / 86_400_000);

function isCardImage(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith('https://cards.scryfall.io/');
}

function load(now: number): Map<string, [string, number]> {
  if (memory) return memory;
  memory = new Map();
  try {
    const raw = window.localStorage.getItem(CARD_IMAGE_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [key, value] of Object.entries(parsed as Stored)) {
        if (!Array.isArray(value)) continue;
        const [url, day] = value;
        if (isCardImage(url) && typeof day === 'number' && today(now) - day <= MAX_AGE_DAYS) {
          memory.set(key, [url, day]);
        }
      }
    }
  } catch {
    // No storage, or not our JSON: start empty.
  }
  return memory;
}

/** The address found earlier for this lookup key, or null. */
export function rememberedImage(key: string, now = Date.now()): string | null {
  return load(now).get(key)?.[0] ?? null;
}

/** Keep an address for later visits. Anything but a cards.scryfall.io address is ignored. */
export function rememberImage(key: string, url: string | null, now = Date.now()): void {
  if (!isCardImage(url)) return;
  const entries = load(now);
  entries.delete(key);
  entries.set(key, [url, today(now)]);
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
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
  } catch {
    // Nothing to clear.
  }
}

/** Test hook: read storage again on the next call. */
export function reloadRememberedImages(): void {
  memory = null;
}
