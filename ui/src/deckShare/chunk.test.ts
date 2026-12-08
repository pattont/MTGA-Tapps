/**
 * The deck Share dialog (`DeckShareDialog.tsx`, with the picture's layout and
 * composer) is reached only through `components/LazyDeckShareDialog.tsx`'s
 * dynamic `import()`, so the deck page's chunk never carries it. Read from
 * the sources.
 */
import { describe, expect, it } from 'vitest';

const SOURCES = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const STATIC_IMPORT = /^\s*(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]/gm;

function staticImports(source: string): string[] {
  return [...source.matchAll(STATIC_IMPORT)].filter((match) => !/^\s*(?:import|export)\s+type\b/.test(match[0])).map((match) => match[1]);
}

/** A glob key ("../components/DeckDetailPage.tsx") for a relative import from `from`, or null for a package. */
function resolve(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  // Keys are relative to this folder: "../api.ts" for src/api.ts, "./deckFacts.ts" for this folder.
  const parts = from.split('/').slice(0, -1);
  for (const piece of spec.split('/')) {
    if (piece === '.') continue;
    if (piece === '..' && parts.length && parts[parts.length - 1] !== '..' && parts[parts.length - 1] !== '.') parts.pop();
    else if (piece === '..' && parts[parts.length - 1] === '.') parts.splice(parts.length - 1, 1, '..');
    else parts.push(piece);
  }
  let joined = parts.join('/');
  if (joined.startsWith('../deckShare/')) joined = `./${joined.slice('../deckShare/'.length)}`;
  for (const ending of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
    if (SOURCES[`${joined}${ending}`] !== undefined) return `${joined}${ending}`;
  }
  return null;
}

function reach(start: string): Set<string> {
  const modules = new Set<string>();
  const todo = [start];
  while (todo.length) {
    const key = todo.pop()!;
    if (modules.has(key)) continue;
    modules.add(key);
    for (const spec of staticImports(SOURCES[key] ?? '')) {
      const next = resolve(key, spec);
      if (next) todo.push(next);
    }
  }
  return modules;
}

describe('the deck Share dialog chunk', () => {
  it('is imported by the lazy wrapper alone, and only dynamically', () => {
    const importers = Object.entries(SOURCES).filter(([path, source]) => !path.startsWith('./') && /deckShare\/DeckShareDialog['"]/.test(source));
    expect(importers.map(([path]) => path)).toEqual(['../components/LazyDeckShareDialog.tsx']);
    const wrapper = SOURCES['../components/LazyDeckShareDialog.tsx'];
    expect(wrapper).toContain("import('../deckShare/DeckShareDialog')");
    expect(staticImports(wrapper).some((spec) => spec.includes('deckShare'))).toBe(false);
  });

  it('never comes in with the deck page: the dialog, the picture and its composer stay out', () => {
    const page = reach('../components/DeckDetailPage.tsx');
    // The walk finds what it should.
    expect(page.has('../components/LazyDeckShareDialog.tsx')).toBe(true);
    expect(page.size).toBeGreaterThan(30);
    for (const heavy of ['./DeckShareDialog.tsx', './pictureComposer.ts', './pictureLayout.ts', './DeckPictureBlock.tsx', '../canvas2d.ts', '../share/XPostField.tsx']) {
      expect(page.has(heavy), heavy).toBe(false);
    }
    // The dialog itself does reach them.
    const dialog = reach('./DeckShareDialog.tsx');
    for (const part of ['./pictureComposer.ts', './pictureLayout.ts', '../canvas2d.ts', '../share/XPostField.tsx']) {
      expect(dialog.has(part), part).toBe(true);
    }
  });
});
