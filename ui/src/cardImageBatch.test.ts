import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BATCH_WINDOW_MS,
  COLLECTION_URL,
  type Fetcher,
  createCardImageBatch,
  scryfallNamedUrl,
} from './cardImageBatch';
import { clearRememberedImages, nameKey, rememberCard, rememberedCard } from './cardImageStore';

const cdn = (id: string, size = 'normal') => `https://cards.scryfall.io/${size}/front/a/b/${id}.jpg?1`;
const uris = (id: string) => ({ normal: cdn(id), large: cdn(id, 'large'), art_crop: cdn(id, 'art_crop') });

type Body = { identifiers: ({ name: string } | { set: string; collector_number: string })[] };

/** A fake collection endpoint answering every identifier from `known` (by lower-case name or set/number). */
function collection(known: Record<string, object>) {
  const bodies: Body[] = [];
  const fetchMock = vi.fn<Fetcher>(async (url, init) => {
    expect(url).toBe(COLLECTION_URL);
    expect(init?.method).toBe('POST');
    const body = JSON.parse(String(init?.body)) as Body;
    bodies.push(body);
    const data: object[] = [];
    const notFound: object[] = [];
    for (const id of body.identifiers) {
      const card = 'name' in id ? known[id.name.toLowerCase()] : known[`${id.set}/${id.collector_number}`];
      if (card) data.push(card);
      else notFound.push(id);
    }
    return new Response(JSON.stringify({ object: 'list', not_found: notFound, data }), { status: 200 });
  });
  return { fetchMock, bodies };
}

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(BATCH_WINDOW_MS + 1);
}

describe('batched card pictures', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearRememberedImages();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks for every card of one window in one request', async () => {
    const { fetchMock, bodies } = collection({
      shock: { name: 'Shock', image_uris: uris('shock') },
      opt: { name: 'Opt', image_uris: uris('opt') },
    });
    const resolveSingle = vi.fn(async (url: string) => url);
    const batch = createCardImageBatch({ fetch: fetchMock, resolveSingle });

    const answers = Promise.all([
      batch.request({ name: 'Shock', size: 'normal' }),
      batch.request({ name: 'Opt', size: 'art_crop' }),
      batch.request({ name: 'Shock', size: 'art_crop' }),
    ]);
    await settle();

    expect(await answers).toEqual([cdn('shock'), cdn('opt', 'art_crop'), cdn('shock', 'art_crop')]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bodies[0].identifiers).toEqual([{ name: 'Shock' }, { name: 'Opt' }]);
    expect(resolveSingle).not.toHaveBeenCalled();
  });

  it('sends 76 cards as two requests', async () => {
    const known: Record<string, object> = {};
    for (let index = 0; index < 76; index += 1) known[`card ${index}`] = { name: `Card ${index}`, image_uris: uris(String(index)) };
    const { fetchMock, bodies } = collection(known);
    const batch = createCardImageBatch({ fetch: fetchMock, resolveSingle: async (url) => url });

    const answers = Promise.all(Object.keys(known).map((name) => batch.request({ name, size: 'normal' })));
    await settle();

    expect((await answers).every((url, index) => url === cdn(String(index)))).toBe(true);
    expect(bodies.map((body) => body.identifiers.length)).toEqual([75, 1]);
  });

  it('does not ask for a card this browser remembers', async () => {
    rememberCard(nameKey('Shock'), { normal: cdn('shock') });
    const { fetchMock } = collection({});
    const batch = createCardImageBatch({ fetch: fetchMock, resolveSingle: async (url) => url });

    expect(batch.remembered({ name: 'Shock', size: 'art_crop' })).toBe(cdn('shock', 'art_crop'));
    expect(await batch.request({ name: 'Shock', size: 'normal' })).toBe(cdn('shock'));
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a printing as set and number', async () => {
    const { fetchMock, bodies } = collection({
      'fdn/123': { name: 'Shock', set: 'fdn', collector_number: '123', image_uris: uris('fdn-shock') },
    });
    const batch = createCardImageBatch({ fetch: fetchMock, resolveSingle: async (url) => url });

    const answer = batch.request({ name: 'Shock', print: 'FDN/123', size: 'art_crop' });
    await settle();

    expect(await answer).toBe(cdn('fdn-shock', 'art_crop'));
    expect(bodies[0].identifiers).toEqual([{ set: 'fdn', collector_number: '123' }]);
    // The printing also answers the name for later pages.
    expect(rememberedCard(nameKey('Shock'))?.urls.normal).toBe(cdn('fdn-shock'));
  });

  it("takes a two-faced card's front face and remembers a split card as wide", async () => {
    const { fetchMock, bodies } = collection({
      'delver of secrets': {
        name: 'Delver of Secrets // Insectile Aberration',
        layout: 'transform',
        card_faces: [
          { name: 'Delver of Secrets', image_uris: uris('delver') },
          { name: 'Insectile Aberration', image_uris: uris('insect') },
        ],
      },
      fire: { name: 'Fire // Ice', layout: 'split', image_uris: uris('fire-ice') },
    });
    const batch = createCardImageBatch({ fetch: fetchMock, resolveSingle: async (url) => url });

    const answers = Promise.all([
      batch.request({ name: 'Delver of Secrets // Insectile Aberration', size: 'normal' }),
      batch.request({ name: 'Fire // Ice', size: 'normal' }),
    ]);
    await settle();

    expect(await answers).toEqual([cdn('delver'), cdn('fire-ice')]);
    expect(bodies[0].identifiers).toEqual([{ name: 'Delver of Secrets' }, { name: 'Fire' }]);
    expect(rememberedCard(nameKey('Fire // Ice'))?.wide).toBe(true);
    expect(rememberedCard(nameKey('Delver of Secrets'))?.wide).toBe(false);
  });

  it('matches names back without regard to case', async () => {
    const { fetchMock } = collection({ 'llanowar elves': { name: 'Llanowar Elves', image_uris: uris('elves') } });
    const batch = createCardImageBatch({ fetch: fetchMock, resolveSingle: async () => 'unused' });

    const answer = batch.request({ name: 'LLANOWAR elves', size: 'normal' });
    await settle();

    expect(await answer).toBe(cdn('elves'));
  });

  it('looks a card the batch does not find up alone by name, as before', async () => {
    const { fetchMock } = collection({});
    const resolveSingle = vi.fn(async () => cdn('arena-only'));
    const batch = createCardImageBatch({ fetch: fetchMock, resolveSingle });

    const answer = batch.request({ name: 'Arena Only Card', size: 'normal' });
    const noSingle = batch.request({ name: 'Arena Only Card', size: 'art_crop', single: false });
    await settle();

    expect(await answer).toBe(cdn('arena-only'));
    expect(await noSingle).toBeNull();
    expect(resolveSingle).toHaveBeenCalledTimes(1);
    expect(resolveSingle).toHaveBeenCalledWith(scryfallNamedUrl('Arena Only Card', 'normal'));
    expect(rememberedCard(nameKey('Arena Only Card'))?.urls.normal).toBe(cdn('arena-only'));
  });

  it('leaves the cards unresolved when the request fails, and does not retry', async () => {
    for (const failure of [
      async () => { throw new TypeError('Failed to fetch'); },
      async () => new Response('', { status: 429 }),
      async () => new Response('not json', { status: 200 }),
    ]) {
      const fetchMock = vi.fn<Fetcher>(failure);
      const resolveSingle = vi.fn(async (url: string) => url);
      const batch = createCardImageBatch({ fetch: fetchMock, resolveSingle });

      const answers = Promise.all([batch.request({ name: 'Shock', size: 'normal' }), batch.request({ name: 'Opt', size: 'normal' })]);
      await settle();
      expect(await answers).toEqual([null, null]);
      await vi.advanceTimersByTimeAsync(120_000);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(resolveSingle).not.toHaveBeenCalled();
      expect(rememberedCard(nameKey('Shock'))).toBeNull();
    }
  });

  it('asks nothing for a placeholder name', async () => {
    const { fetchMock } = collection({});
    const batch = createCardImageBatch({ fetch: fetchMock, resolveSingle: async (url) => url });

    expect(await batch.request({ name: 'Card #12345', size: 'normal' })).toBeNull();
    expect(await batch.request({ name: null, size: 'normal' })).toBeNull();
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
