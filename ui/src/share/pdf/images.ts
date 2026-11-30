/**
 * Card images for the report, fetched before the PDF is drawn so that a card
 * whose image cannot be had becomes a named placeholder (never a blank).
 *
 * The tracker's own urls come first: `/api/game/share` gives cards.scryfall.io
 * images (no request limit) for printings in the local id cache. Cards
 * without one are looked up in one Scryfall `/cards/collection` batch,
 * through the dashboard's `scryfallFetch` queue, by the printing the tracker
 * knows (`set/number`), else by name. Offline, or when Scryfall answers
 * nothing, every card is a placeholder and the export still succeeds.
 */
import { scryfallFetch } from '../../scryfallQueue';
import type { GameShare } from './model';

/** Images as data URIs, by card name. */
export interface ReportImages {
  cards: Record<string, string>;
  art: Record<string, string>;
}

type Version = 'normal' | 'art_crop';

/** fetch(), narrowed to what the report calls it with. */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

interface ScryfallCard {
  name?: string;
  set?: string;
  collector_number?: string;
  image_uris?: Record<string, string>;
  card_faces?: { name?: string; image_uris?: Record<string, string> }[];
}

const COLLECTION_URL = 'https://api.scryfall.com/cards/collection';
/** Scryfall's limit of identifiers in one collection request. */
const COLLECTION_BATCH = 75;
const IMAGE_TIMEOUT_MS = 10_000;
const LOOKUP_TIMEOUT_MS = 10_000;
const CONCURRENCY = 4;

function frontFace(name: string): string {
  return name.split(' // ')[0].trim();
}

function withTimeout(ms: number, outer?: AbortSignal): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timed out')), ms);
  const onAbort = () => controller.abort(outer?.reason);
  outer?.addEventListener('abort', onAbort, { once: true });
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onAbort);
    },
  };
}

/** Image urls from one Scryfall collection batch, by card name; empty on any failure. */
async function lookUp(
  names: string[],
  share: GameShare,
  apiFetch: Fetcher,
  signal?: AbortSignal,
): Promise<Map<string, Record<string, string>>> {
  const found = new Map<string, Record<string, string>>();
  for (let start = 0; start < names.length; start += COLLECTION_BATCH) {
    const batch = names.slice(start, start + COLLECTION_BATCH);
    type Identifier = { set: string; collector_number: string } | { name: string };
    const identifiers = batch.map((name): Identifier => {
      const print = share.cards[name]?.print;
      const match = print ? /^([^/]+)\/(.+)$/.exec(print) : null;
      return match ? { set: match[1], collector_number: match[2] } : { name: frontFace(name) };
    });
    const timer = withTimeout(LOOKUP_TIMEOUT_MS, signal);
    try {
      const response = await apiFetch(COLLECTION_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ identifiers }),
        signal: timer.signal,
      });
      if (!response.ok) continue;
      const body = (await response.json()) as { data?: ScryfallCard[] };
      for (const card of body.data ?? []) {
        const uris = card.image_uris ?? card.card_faces?.[0]?.image_uris;
        if (!uris) continue;
        batch.forEach((name, index) => {
          const id = identifiers[index];
          const same =
            'set' in id
              ? card.set?.toLowerCase() === id.set.toLowerCase() && card.collector_number === id.collector_number
              : frontFace(card.name ?? '').toLowerCase() === id.name.toLowerCase();
          if (same && !found.has(name)) found.set(name, uris);
        });
      }
    } catch {
      // Offline or refused: those cards stay placeholders.
    } finally {
      timer.done();
    }
  }
  return found;
}

function isImage(bytes: Uint8Array): 'jpeg' | 'png' | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  return null;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** One image as a data URI, or null when it cannot be had in time. */
async function download(url: string, fetchImpl: Fetcher, signal?: AbortSignal): Promise<string | null> {
  const timer = withTimeout(IMAGE_TIMEOUT_MS, signal);
  try {
    const response = await fetchImpl(url, { signal: timer.signal });
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    const format = isImage(bytes);
    return format ? `data:image/${format};base64,${toBase64(bytes)}` : null;
  } catch {
    return null;
  } finally {
    timer.done();
  }
}

async function inTurns<T>(tasks: (() => Promise<T>)[], width: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++;
      results[index] = await tasks[index]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, tasks.length) }, worker));
  return results;
}

export interface ImageRequest {
  /** Whole cards (the opening hand). */
  cards: string[];
  /** Art crops (the dark header's backdrop). */
  art: string[];
}

export async function loadReportImages(
  request: ImageRequest,
  share: GameShare,
  {
    apiFetch = scryfallFetch,
    imageFetch = (input, init) => fetch(input, init),
    signal,
  }: { apiFetch?: Fetcher; imageFetch?: Fetcher; signal?: AbortSignal } = {},
): Promise<ReportImages> {
  const wanted: { name: string; version: Version }[] = [
    ...[...new Set(request.cards)].map((name) => ({ name, version: 'normal' as const })),
    ...[...new Set(request.art)].map((name) => ({ name, version: 'art_crop' as const })),
  ];
  const direct = (name: string, version: Version) =>
    (version === 'normal' ? share.cards[name]?.image_url : share.cards[name]?.art_url) ?? null;
  const missing = [...new Set(wanted.filter(({ name, version }) => !direct(name, version)).map(({ name }) => name))];
  const looked = missing.length ? await lookUp(missing, share, apiFetch, signal) : new Map<string, Record<string, string>>();
  const urls = wanted.map(({ name, version }) => direct(name, version) ?? looked.get(name)?.[version] ?? null);
  const data = await inTurns(
    urls.map((url) => () => (url ? download(url, imageFetch, signal) : Promise.resolve(null))),
    CONCURRENCY,
  );
  const images: ReportImages = { cards: {}, art: {} };
  wanted.forEach(({ name, version }, index) => {
    const uri = data[index];
    if (uri) images[version === 'normal' ? 'cards' : 'art'][name] = uri;
  });
  return images;
}
