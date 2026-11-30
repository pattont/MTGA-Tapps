import { describe, expect, it, vi } from 'vitest';
import { loadReportImages, type Fetcher } from './images';
import { baseShare } from './testGames';

const JPEG = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4];

function imageResponse(bytes: number[] = JPEG, status = 200): Response {
  return new Response(new Uint8Array(bytes).buffer, { status, headers: { 'Content-Type': 'image/jpeg' } });
}

describe('report images', () => {
  it('uses the tracker urls first and looks the rest up in one batch, by printing then by name', async () => {
    const share = baseShare();
    const apiFetch = vi.fn<Fetcher>(async () =>
      Response.json({
        data: [
          { name: 'Island', set: 'dmu', collector_number: '278', image_uris: { normal: 'https://img/island.jpg', art_crop: 'https://img/island-art.jpg' } },
          { name: 'Mountain', set: 'woe', collector_number: '1', image_uris: { normal: 'https://img/mountain.jpg' } },
          {
            name: 'Garruk, Primal Hunter // Back',
            set: 'm12',
            collector_number: '9',
            card_faces: [{ image_uris: { normal: 'https://img/garruk.jpg', art_crop: 'https://img/garruk-art.jpg' } }],
          },
        ],
      }),
    );
    const imageFetch = vi.fn<Fetcher>(async (url) => (url.includes('mountain') ? imageResponse([1, 2, 3]) : imageResponse()));

    const images = await loadReportImages(
      { cards: ['Opt', 'Island', 'Mountain'], art: ['Lightning Strike', 'Garruk, Primal Hunter'] },
      share,
      { apiFetch, imageFetch },
    );

    expect(apiFetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(apiFetch.mock.calls[0][1]?.body));
    expect(body.identifiers).toEqual([
      { set: 'dmu', collector_number: '278' },
      { name: 'Mountain' },
      { name: 'Garruk, Primal Hunter' },
    ]);
    const fetched = imageFetch.mock.calls.map(([url]) => url);
    expect(fetched).toContain('https://cards.scryfall.io/normal/front/a/b/opt.jpg');
    expect(fetched).toContain('https://cards.scryfall.io/art_crop/front/c/d/strike.jpg');
    expect(fetched).toContain('https://img/garruk-art.jpg');
    expect(Object.keys(images.cards).sort()).toEqual(['Island', 'Opt']);
    expect(images.cards.Opt).toMatch(/^data:image\/jpeg;base64,/);
    // Not an image: left for the named placeholder.
    expect(images.cards.Mountain).toBeUndefined();
    expect(Object.keys(images.art).sort()).toEqual(['Garruk, Primal Hunter', 'Lightning Strike']);
  });

  it('still answers, with placeholders, when offline', async () => {
    const offline = vi.fn<Fetcher>(async () => {
      throw new TypeError('Failed to fetch');
    });
    const images = await loadReportImages({ cards: ['Opt', 'Island'], art: ['Lightning Strike'] }, baseShare(), {
      apiFetch: offline,
      imageFetch: offline,
    });
    expect(images).toEqual({ cards: {}, art: {} });
  });

  it('makes no request when nothing is asked for', async () => {
    const apiFetch = vi.fn<Fetcher>();
    const imageFetch = vi.fn<Fetcher>();
    await loadReportImages({ cards: [], art: [] }, baseShare(), { apiFetch, imageFetch });
    expect(apiFetch).not.toHaveBeenCalled();
    expect(imageFetch).not.toHaveBeenCalled();
  });

  it('drops an image that answers with an error', async () => {
    const images = await loadReportImages({ cards: ['Opt'], art: [] }, baseShare(), {
      apiFetch: vi.fn<Fetcher>(),
      imageFetch: vi.fn<Fetcher>(async () => imageResponse(JPEG, 404)),
    });
    expect(images.cards).toEqual({});
  });
});
