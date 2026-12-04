/**
 * Card pictures for cards the tracker has no local address for, asked of
 * Scryfall in one request per page instead of one per card.
 *
 * Callers ask for a card's picture by name (front face) and, where they know
 * it, its printing (`set/number`). Asks made within `BATCH_WINDOW_MS` (all
 * that one React commit mounts) are gathered, cards this browser already
 * remembers (`cardImageStore.ts`) left out, and sent as one
 * `POST /cards/collection` per `COLLECTION_BATCH` cards through the
 * dashboard's Scryfall queue (`scryfallFetch`, 2 a second, a minute's pause
 * after a refused request). Each card found is remembered with every size the
 * dashboard draws and whether Scryfall draws it sideways.
 *
 * A card the batch does not find (an Arena-only or oddly spelled name) is
 * looked up alone by name, the way every card was before, unless the caller
 * has its own fallback. A request that fails (offline, refused, not JSON)
 * leaves its cards unresolved for this page; nothing is retried on its own.
 * Only card names and printings are sent.
 */
import {
  type CardImageSize,
  nameKey,
  printKey,
  rememberCard,
  rememberCards,
  rememberedImage,
} from './cardImageStore';
import { frontFaceName } from './manaCosts';
import { scryfallResolver } from './replay/images';
import { scryfallFetch } from './scryfallQueue';

export const COLLECTION_URL = 'https://api.scryfall.com/cards/collection';
/** Scryfall's limit of identifiers in one collection request. */
export const COLLECTION_BATCH = 75;
/** How long asks are gathered before a request goes out. */
export const BATCH_WINDOW_MS = 25;
/** A collection request that has not answered by then counts as failed. */
export const BATCH_TIMEOUT_MS = 15_000;

export type { CardImageSize };

export interface CardImageAsk {
  /** The card's name; a two-faced card's front face is used. */
  name?: string | null;
  /** The printing, `set/number`, asked for instead of the name when known. */
  print?: string | null;
  size: CardImageSize;
  /** On a card the batch does not find, look it up alone by name (default true). */
  single?: boolean;
}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export interface CardImageBatchOptions {
  /** fetch for the collection request; defaults to `scryfallFetch`. */
  fetch?: Fetcher;
  /** The single lookup by name (a final CDN address); defaults to the replay's resolver. */
  resolveSingle?: (url: string) => Promise<string>;
  windowMs?: number;
}

type Identifier = { set: string; collector_number: string } | { name: string };
type Outcome = 'found' | 'missing' | 'failed';

interface Wanted {
  key: string;
  identifier: Identifier;
  settle: (outcome: Outcome) => void;
}

interface ScryfallCard {
  name?: string;
  set?: string;
  collector_number?: string;
  layout?: string;
  image_uris?: Partial<Record<CardImageSize, string>>;
  card_faces?: { name?: string; image_uris?: Partial<Record<CardImageSize, string>> }[];
}

const PRINT = /^([a-z0-9]+)\/([^/?#\s]+)$/iu;

/** The single named lookup, as the dashboard made it for every card before batching. */
export function scryfallNamedUrl(name: string, size: CardImageSize): string {
  const params = new URLSearchParams({ exact: frontFaceName(name), format: 'image', version: size });
  return `https://api.scryfall.com/cards/named?${params.toString()}`;
}

/** The store key and collection identifier for an ask; null when it names nothing. */
function identify(ask: Pick<CardImageAsk, 'name' | 'print'>): { key: string; identifier: Identifier } | null {
  const print = ask.print ? PRINT.exec(ask.print.trim()) : null;
  if (print) {
    return {
      key: printKey(`${print[1]}/${print[2]}`),
      identifier: { set: print[1].toLowerCase(), collector_number: print[2] },
    };
  }
  const name = ask.name ? frontFaceName(ask.name) : '';
  if (!name || /^Card #\d+$/u.test(name)) return null;
  return { key: nameKey(name), identifier: { name } };
}

function namesOf(card: ScryfallCard): Set<string> {
  const names = new Set<string>();
  const add = (name?: string) => {
    if (!name) return;
    names.add(name.trim().toLowerCase());
    for (const part of name.split(' // ')) names.add(part.trim().toLowerCase());
  };
  add(card.name);
  card.card_faces?.forEach((face) => add(face.name));
  return names;
}

function matches(identifier: Identifier, card: ScryfallCard, names: Set<string>): boolean {
  if ('set' in identifier) {
    return (
      card.set?.toLowerCase() === identifier.set &&
      card.collector_number?.toLowerCase() === identifier.collector_number.toLowerCase()
    );
  }
  return names.has(identifier.name.toLowerCase());
}

export function createCardImageBatch(opts: CardImageBatchOptions = {}) {
  const fetchImpl = opts.fetch ?? scryfallFetch;
  const resolveSingle = opts.resolveSingle ?? scryfallResolver();
  const windowMs = opts.windowMs ?? BATCH_WINDOW_MS;
  /** A card's batch answer, pending or settled; a failed one is dropped so a later page asks again. */
  const cards = new Map<string, Promise<Outcome>>();
  const singles = new Map<string, Promise<string | null>>();
  let queued: Wanted[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function send(batch: Wanted[]): Promise<void> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error('timed out')), BATCH_TIMEOUT_MS);
    let data: ScryfallCard[];
    try {
      const response = await fetchImpl(COLLECTION_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ identifiers: batch.map((wanted) => wanted.identifier) }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Scryfall collection answered ${response.status}`);
      const body = (await response.json()) as { data?: unknown };
      if (!Array.isArray(body?.data)) throw new Error('Scryfall collection answer has no data');
      data = body.data as ScryfallCard[];
    } catch {
      // Offline, refused or not JSON: these cards stay as they are, asked again on a later page.
      for (const wanted of batch) {
        cards.delete(wanted.key);
        wanted.settle('failed');
      }
      return;
    } finally {
      clearTimeout(timeout);
    }
    const found: Parameters<typeof rememberCards>[0] = [];
    const outcomes = batch.map((wanted): Outcome => {
      for (const card of data) {
        const names = namesOf(card);
        if (!matches(wanted.identifier, card, names)) continue;
        const urls = card.image_uris ?? card.card_faces?.[0]?.image_uris;
        if (!urls) return 'missing';
        const wide = card.layout === 'split';
        found.push({ key: wanted.key, urls, wide });
        // A printing also answers its name, unless the name has a picture of its own.
        const name = card.name ? nameKey(card.name) : null;
        if (name && name !== wanted.key && !rememberedImage(name, 'normal')) found.push({ key: name, urls, wide });
        return 'found';
      }
      return 'missing';
    });
    rememberCards(found);
    batch.forEach((wanted, index) => wanted.settle(outcomes[index]));
  }

  function flush(): void {
    timer = null;
    const batch = queued;
    queued = [];
    for (let start = 0; start < batch.length; start += COLLECTION_BATCH) {
      void send(batch.slice(start, start + COLLECTION_BATCH));
    }
  }

  function outcomeFor(key: string, identifier: Identifier): Promise<Outcome> {
    let outcome = cards.get(key);
    if (!outcome) {
      outcome = new Promise<Outcome>((settle) => queued.push({ key, identifier, settle }));
      cards.set(key, outcome);
      timer ??= setTimeout(flush, windowMs);
    }
    return outcome;
  }

  function single(name: string, size: CardImageSize): Promise<string | null> {
    const key = `${size}|${nameKey(name)}`;
    let found = singles.get(key);
    if (!found) {
      found = resolveSingle(scryfallNamedUrl(name, size)).then(
        (url) => {
          rememberCard(nameKey(name), { [size]: url });
          return url;
        },
        () => {
          // Not found, or Scryfall unreachable: try again on a later visit.
          singles.delete(key);
          return null;
        },
      );
      singles.set(key, found);
    }
    return found;
  }

  /** The address this browser already remembers for an ask, or null (no request). */
  function remembered(ask: Pick<CardImageAsk, 'name' | 'print' | 'size'>): string | null {
    const id = identify(ask);
    return id ? rememberedImage(id.key, ask.size) : null;
  }

  /** A card's cards.scryfall.io address, or null when it cannot be had now. */
  async function request(ask: CardImageAsk): Promise<string | null> {
    const id = identify(ask);
    if (!id) return null;
    const known = rememberedImage(id.key, ask.size);
    if (known) return known;
    const outcome = await outcomeFor(id.key, id.identifier);
    if (outcome === 'failed') return null;
    if (outcome === 'found') {
      const url = rememberedImage(id.key, ask.size);
      if (url) return url;
    }
    return ask.single !== false && ask.name ? single(ask.name, ask.size) : null;
  }

  return { request, remembered };
}

let shared = createCardImageBatch();

/** Ask for a card's picture through the page's shared batch. */
export function requestCardImage(ask: CardImageAsk): Promise<string | null> {
  return shared.request(ask);
}

/** A remembered address for an ask, with no request. */
export function rememberedCardImage(ask: Pick<CardImageAsk, 'name' | 'print' | 'size'>): string | null {
  return shared.remembered(ask);
}

/** Test hook: a fresh shared batch (storage is left alone). */
export function resetCardImageBatch(opts: CardImageBatchOptions = {}): void {
  shared = createCardImageBatch(opts);
}
