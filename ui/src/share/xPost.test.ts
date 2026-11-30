import { describe, expect, it } from 'vitest';
import { makeSampleStream } from '../replay/fixtures/sampleStream';
import { buildVideoPlan } from '../replay/export/videoPlan';
import { openingEndIndex } from '../replay/scrub';
import { suggestedSpeed, videoLengths } from './videoLengths';
import { X_BRAND_LINE, composePost, linkLine, postCore, validLink, xIntentUrl, xLength } from './xPost';

describe('X post length', () => {
  it('counts most text once, CJK and emoji twice, and every link as 23', () => {
    expect(xLength('hello')).toBe(5);
    expect(xLength('café · ok')).toBe(9);
    expect(xLength('日本')).toBe(4);
    expect(xLength('🔥')).toBe(2);
    expect(xLength('👍🏽')).toBe(2);
    expect(xLength('Full game: https://youtu.be/abc123?t=42')).toBe('Full game: '.length + 23);
    expect(xLength('tappstracker.com')).toBe(23);
    expect(xLength(X_BRAND_LINE)).toBe('Tracked with @tappstracker · '.length + 23);
  });

  it('counts any http(s) link as 23 whatever its ending, without the punctuation after it', () => {
    expect(xLength('https://example.de/abcdefghijklmnopqrstuvwxyz0123456789')).toBe(23);
    expect(xLength('https://bsky.app/profile/x')).toBe(23);
    expect(xLength('(see https://youtu.be/abc).')).toBe('(see '.length + 23 + ').'.length);
    expect(xLength('https://youtu.be/abc, then')).toBe(23 + ', then'.length);
  });

  it('counts a bare domain on a known ending as a link, country suffix included, and nothing else', () => {
    expect(xLength('see example.co.uk')).toBe('see '.length + 23);
    expect(xLength('foo.io')).toBe(23);
    expect(xLength('Mono-Red.Aggro')).toBe(14);
    expect(xLength('Final life: 3.5')).toBe(15);
  });
});

describe('X post lines', () => {
  const options = { link: '', brandLine: true, hashtag: true };

  it('adds the link, product line and hashtag under your text', () => {
    expect(composePost('Won.', options)).toBe(`Won.\n\n${X_BRAND_LINE}\n#MTGArena`);
    expect(composePost('Won.', { link: 'https://youtu.be/x', brandLine: false, hashtag: true })).toBe(
      'Won.\n\nFull game: https://youtu.be/x\n\n#MTGArena',
    );
    expect(composePost('', { link: '', brandLine: false, hashtag: false })).toBe('');
  });

  it('takes the added lines back off, so switching them never touches your words', () => {
    const link = 'https://www.youtube.com/watch?v=abc&t=42s';
    const text = composePost('My words.\nSecond line.', { link, brandLine: true, hashtag: true });
    expect(postCore(text, link)).toBe('My words.\nSecond line.');
    expect(composePost(postCore(text, link), { link: '', brandLine: false, hashtag: true })).toBe('My words.\nSecond line.\n\n#MTGArena');
    expect(text).toContain(linkLine(link));
  });

  it('accepts only links that look like links', () => {
    expect(validLink(' https://youtu.be/abc ')).toBe('https://youtu.be/abc');
    expect(validLink('youtu.be/abc')).toBe('');
    expect(validLink('not a link')).toBe('');
  });

  it('builds a composer link that decodes back to the exact text', () => {
    const text = 'Café crème 🔥 ½ — “quotes” & more\n\nFull game: https://www.youtube.com/watch?v=abc&t=42s\n\nTracked with @tappstracker · tappstracker.com\n#MTGArena';
    const url = xIntentUrl(text);
    expect(url.startsWith('https://x.com/intent/tweet?text=')).toBe(true);
    expect(new URL(url).searchParams.get('text')).toBe(text);
    // Nothing in the text can end the parameter early.
    expect(url.slice('https://x.com/intent/tweet?text='.length)).not.toMatch(/[ #&?\n]/);
  });
});

describe('video lengths', () => {
  it('match the export plan at its defaults, faster speeds shorter', () => {
    const { events } = makeSampleStream();
    const lengths = videoLengths(events, 'paced');
    const fromIndex = openingEndIndex(events);
    expect(lengths[1]).toBe(buildVideoPlan(events, { speed: 1, pacing: 'paced', fromIndex }).seconds);
    expect(lengths[2]).toBe(buildVideoPlan(events, { speed: 2, pacing: 'paced', fromIndex }).seconds);
    expect(lengths[4]).toBeLessThan(lengths[2]);
    expect(lengths[2]).toBeLessThan(lengths[1]);
  });

  it('suggests the slowest speed that fits X’s 2:20', () => {
    expect(suggestedSpeed({ 1: 120, 2: 60, 4: 30 })).toBe(1);
    expect(suggestedSpeed({ 1: 198, 2: 100, 4: 51 })).toBe(2);
    expect(suggestedSpeed({ 1: 600, 2: 300, 4: 141 })).toBeNull();
    expect(suggestedSpeed({ 1: 140, 2: 70, 4: 35 })).toBe(1);
  });
});
