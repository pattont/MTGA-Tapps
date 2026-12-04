import { beforeEach, describe, expect, it } from 'vitest';
import {
  CARD_IMAGE_STORAGE_KEY,
  MAX_AGE_DAYS,
  MAX_ENTRIES,
  OLD_CARD_IMAGE_STORAGE_KEY,
  clearRememberedImages,
  nameKey,
  printKey,
  rememberCard,
  rememberedCard,
  rememberedImage,
  reloadRememberedImages,
} from './cardImageStore';

const DAY = 86_400_000;
const url = (id: string, size = 'normal') => `https://cards.scryfall.io/${size}/front/a/b/${id}.jpg?1700`;

describe('remembered card picture addresses', () => {
  beforeEach(() => {
    clearRememberedImages();
  });

  it('keeps every size of a card across page loads', () => {
    rememberCard('n:shock', { normal: url('shock'), art_crop: url('shock', 'art_crop'), large: url('shock', 'large') }, { now: 10 * DAY });
    reloadRememberedImages();

    expect(rememberedImage('n:shock', 'normal', 10 * DAY)).toBe(url('shock'));
    expect(rememberedImage('n:shock', 'art_crop', 10 * DAY)).toBe(url('shock', 'art_crop'));
    expect(rememberedImage('n:shock', 'large', 10 * DAY)).toBe(url('shock', 'large'));
    expect(rememberedImage('n:opt', 'normal', 10 * DAY)).toBeNull();
    // One address is stored; the others follow its path.
    const stored = JSON.parse(window.localStorage.getItem(CARD_IMAGE_STORAGE_KEY) ?? '{}');
    expect(stored['n:shock']).toEqual({ u: url('shock'), d: 10 });
  });

  it('keeps a size whose address does not follow the pattern as it is', () => {
    const odd = 'https://cards.scryfall.io/art_crop/back/a/b/odd.jpg';
    rememberCard('n:odd', { normal: url('odd'), art_crop: odd });
    reloadRememberedImages();

    expect(rememberedImage('n:odd', 'art_crop')).toBe(odd);
    expect(rememberedImage('n:odd', 'large')).toBe(url('odd', 'large'));
  });

  it('merges a size found later into the card and keeps wide', () => {
    rememberCard('n:fire', { art_crop: url('fire', 'art_crop') }, { wide: true });
    rememberCard('n:fire', { normal: url('fire') });
    reloadRememberedImages();

    expect(rememberedCard('n:fire')).toEqual({
      urls: { normal: url('fire'), large: url('fire', 'large'), art_crop: url('fire', 'art_crop') },
      wide: true,
    });
  });

  it('keeps only cards.scryfall.io addresses', () => {
    rememberCard('n:shock', { normal: 'https://example.com/shock.jpg' });
    rememberCard('n:opt', { normal: null });

    expect(rememberedCard('n:shock')).toBeNull();
    expect(window.localStorage.getItem(CARD_IMAGE_STORAGE_KEY)).toBeNull();
  });

  it('forgets a card after the age limit', () => {
    rememberCard('n:shock', { normal: url('shock') }, { now: 10 * DAY });
    reloadRememberedImages();
    expect(rememberedImage('n:shock', 'normal', (10 + MAX_AGE_DAYS) * DAY)).toBe(url('shock'));

    reloadRememberedImages();
    expect(rememberedImage('n:shock', 'normal', (11 + MAX_AGE_DAYS) * DAY)).toBeNull();
  });

  it('drops the oldest cards past the cap', () => {
    for (let index = 0; index <= MAX_ENTRIES; index += 1) rememberCard(`n:card ${index}`, { normal: url(String(index)) });

    expect(rememberedCard('n:card 0')).toBeNull();
    expect(rememberedImage('n:card 1', 'normal')).toBe(url('1'));
    expect(rememberedImage(`n:card ${MAX_ENTRIES}`, 'normal')).toBe(url(String(MAX_ENTRIES)));
  });

  it('starts empty when storage holds something else', () => {
    window.localStorage.setItem(CARD_IMAGE_STORAGE_KEY, '["not ours"]');
    reloadRememberedImages();
    expect(rememberedCard('n:shock')).toBeNull();

    window.localStorage.setItem(CARD_IMAGE_STORAGE_KEY, '{broken');
    reloadRememberedImages();
    expect(rememberedCard('n:shock')).toBeNull();
  });

  it('reads the first version once and drops it', () => {
    const now = 20 * DAY;
    window.localStorage.setItem(
      OLD_CARD_IMAGE_STORAGE_KEY,
      JSON.stringify({ 'normal|shock': [url('shock'), 19], 'art_crop|opt': [url('opt', 'art_crop'), 19], junk: 1 }),
    );
    reloadRememberedImages();

    expect(rememberedImage('n:shock', 'art_crop', now)).toBe(url('shock', 'art_crop'));
    expect(rememberedImage('n:opt', 'normal', now)).toBe(url('opt'));
    expect(window.localStorage.getItem(OLD_CARD_IMAGE_STORAGE_KEY)).toBeNull();
  });

  it('keys a card by its front face, case aside, and a printing by set and number', () => {
    expect(nameKey('Fire // Ice')).toBe('n:fire');
    expect(nameKey(' Shock ')).toBe('n:shock');
    expect(printKey('FDN/123')).toBe('p:fdn/123');
  });
});
