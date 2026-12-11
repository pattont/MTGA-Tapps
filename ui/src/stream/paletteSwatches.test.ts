// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { PALETTE_SWATCHES, TYPE_SWATCH_NAMES } from './paletteSwatches';

// The stylesheet is read from disk: the test runner hands back an empty string
// for a stylesheet import. Node's modules are loaded by name, as the PDF tests do,
// because the dashboard's type check has no Node types.
interface NodeFs {
  readFileSync(path: string, encoding: 'utf8'): string;
}

let css = '';

beforeAll(async () => {
  const name = 'node:fs';
  const fs = (await import(/* @vite-ignore */ name)) as NodeFs;
  const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
  css = fs.readFileSync(`${cwd}/src/stream/stream.css`, 'utf8');
});

const COLORBLIND_START = ".sk[data-palette='colorblind'] {";

describe('PALETTE_SWATCHES', () => {
  const split = () => css.indexOf(COLORBLIND_START);
  const standardCss = () => css.slice(0, split());
  const colorblindCss = () => css.slice(split(), css.indexOf('}', split()));

  it('finds the colorblind block', () => {
    expect(split()).toBeGreaterThan(0);
  });

  it('holds stream.css’s standard colors', () => {
    const { win, loss, types } = PALETTE_SWATCHES.standard;
    const standard = standardCss();
    expect(standard).toContain(`--sk-win: ${win};`);
    expect(standard).toContain(`--sk-loss: ${loss};`);
    TYPE_SWATCH_NAMES.forEach((name, index) => {
      expect(standard).toContain(`--sk-stripe-${name}: ${types[index]};`);
    });
  });

  it('holds stream.css’s colorblind colors, losses unchanged', () => {
    const { win, loss, types } = PALETTE_SWATCHES.colorblind;
    const colorblind = colorblindCss();
    expect(colorblind).toContain(`--sk-win: ${win};`);
    expect(colorblind).not.toContain('--sk-loss');
    expect(loss).toBe(PALETTE_SWATCHES.standard.loss);
    TYPE_SWATCH_NAMES.forEach((name, index) => {
      expect(colorblind).toContain(`--sk-stripe-${name}: ${types[index]};`);
    });
  });
});
