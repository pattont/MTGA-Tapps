import { beforeEach, describe, expect, it } from 'vitest';
import html from '../index.html?raw';
import { applyPalette, persistPalette, PALETTE_STORAGE_KEY, readPalette } from './palette';

describe('palette', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-palette');
  });

  it('is standard with nothing stored', () => {
    expect(readPalette()).toBe('standard');
  });

  it('reads a bad stored value as standard', () => {
    localStorage.setItem(PALETTE_STORAGE_KEY, 'Colorblind');
    expect(readPalette()).toBe('standard');
    localStorage.setItem(PALETTE_STORAGE_KEY, 'deuteranopia');
    expect(readPalette()).toBe('standard');
  });

  it('remembers colorblind under tapps.palette and sets the attribute', () => {
    persistPalette('colorblind');
    expect(localStorage.getItem('tapps.palette')).toBe('colorblind');
    expect(readPalette()).toBe('colorblind');
    expect(document.documentElement.dataset.palette).toBe('colorblind');
  });

  it('takes the attribute away for standard', () => {
    persistPalette('colorblind');
    persistPalette('standard');
    expect(readPalette()).toBe('standard');
    expect(document.documentElement.hasAttribute('data-palette')).toBe(false);
  });

  it('applies to another element when given one', () => {
    const element = document.createElement('div');
    applyPalette('colorblind', element);
    expect(element.dataset.palette).toBe('colorblind');
    expect(document.documentElement.hasAttribute('data-palette')).toBe(false);
    applyPalette('standard', element);
    expect(element.hasAttribute('data-palette')).toBe(false);
  });

  it('is applied before first paint by index.html with the same key and value', () => {
    expect(html).toContain(`localStorage.getItem('${PALETTE_STORAGE_KEY}') === 'colorblind'`);
    expect(html).toContain("document.documentElement.dataset.palette = 'colorblind'");
  });
});
