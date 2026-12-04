import { beforeEach, describe, expect, it } from 'vitest';
import {
  CARD_IMAGE_STORAGE_KEY,
  MAX_AGE_DAYS,
  MAX_ENTRIES,
  clearRememberedImages,
  reloadRememberedImages,
  rememberImage,
  rememberedImage,
} from './cardImageStore';

const DAY = 86_400_000;
const url = (id: string) => `https://cards.scryfall.io/normal/front/a/b/${id}.jpg`;

describe('remembered card picture addresses', () => {
  beforeEach(() => {
    clearRememberedImages();
  });

  it('keeps an address across page loads', () => {
    rememberImage('normal|shock', url('shock'), 10 * DAY);
    reloadRememberedImages();

    expect(rememberedImage('normal|shock', 10 * DAY)).toBe(url('shock'));
    expect(rememberedImage('normal|opt', 10 * DAY)).toBeNull();
  });

  it('keeps only cards.scryfall.io addresses', () => {
    rememberImage('normal|shock', 'https://example.com/shock.jpg');
    rememberImage('normal|opt', null);

    expect(rememberedImage('normal|shock')).toBeNull();
    expect(window.localStorage.getItem(CARD_IMAGE_STORAGE_KEY)).toBeNull();
  });

  it('forgets an address after the age limit', () => {
    rememberImage('normal|shock', url('shock'), 10 * DAY);
    reloadRememberedImages();
    expect(rememberedImage('normal|shock', (10 + MAX_AGE_DAYS) * DAY)).toBe(url('shock'));

    reloadRememberedImages();
    expect(rememberedImage('normal|shock', (11 + MAX_AGE_DAYS) * DAY)).toBeNull();
  });

  it('drops the oldest entries past the cap', () => {
    for (let index = 0; index <= MAX_ENTRIES; index += 1) rememberImage(`normal|card ${index}`, url(String(index)));

    expect(rememberedImage('normal|card 0')).toBeNull();
    expect(rememberedImage('normal|card 1')).toBe(url('1'));
    expect(rememberedImage(`normal|card ${MAX_ENTRIES}`)).toBe(url(String(MAX_ENTRIES)));
  });

  it('starts empty when storage holds something else', () => {
    window.localStorage.setItem(CARD_IMAGE_STORAGE_KEY, '["not ours"]');
    reloadRememberedImages();
    expect(rememberedImage('normal|shock')).toBeNull();

    window.localStorage.setItem(CARD_IMAGE_STORAGE_KEY, '{broken');
    reloadRememberedImages();
    expect(rememberedImage('normal|shock')).toBeNull();
  });
});
