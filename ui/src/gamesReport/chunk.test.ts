/**
 * The games report's PDF maker (`gamesReport/pdf/index.ts`, with @react-pdf
 * and its fonts, about 1.3 MB) is reached only through
 * `gamesReportPdfLoader.ts`'s dynamic `import()`, so it stays out of the
 * page's own chunk and the dialog's. Read from the sources.
 */
import { describe, expect, it } from 'vitest';

const SOURCES = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const STATIC_IMPORT = /^\s*(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]/gm;

function staticImports(source: string): string[] {
  return [...source.matchAll(STATIC_IMPORT)].filter((match) => !/^\s*(?:import|export)\s+type\b/.test(match[0])).map((match) => match[1]);
}

/** A glob key for a relative import from `from` ("./x.ts", "../coach/pdf/model.ts"), or null for a package. */
function resolve(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const parts = from.split('/').slice(0, -1).filter((piece) => piece !== '.');
  for (const piece of spec.split('/')) {
    if (piece === '.') continue;
    if (piece === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop();
    else parts.push(piece);
  }
  let joined = parts.join('/');
  // A path that leaves this folder and comes back ("../gamesReport/x") is one of ours.
  if (joined.startsWith('../gamesReport/')) joined = joined.slice('../gamesReport/'.length);
  const base = joined.startsWith('..') ? joined : `./${joined}`;
  for (const ending of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
    if (SOURCES[`${base}${ending}`] !== undefined) return `${base}${ending}`;
  }
  return null;
}

/** Every package a module reaches through static imports. */
function packagesReached(start: string): Set<string> {
  const seen = new Set<string>();
  const packages = new Set<string>();
  const todo = [start];
  while (todo.length) {
    const key = todo.pop()!;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const spec of staticImports(SOURCES[key] ?? '')) {
      const next = resolve(key, spec);
      if (next) todo.push(next);
      else if (!spec.startsWith('.')) packages.add(spec);
    }
  }
  return packages;
}

describe('the games report PDF chunk', () => {
  it('is imported by the loader alone, and only dynamically', () => {
    const importers = Object.entries(SOURCES).filter(([path, source]) => {
      if (path.startsWith('./pdf/')) return false;
      if (path.startsWith('./')) return /['"]\.\/pdf(?:\/index)?['"]/.test(source);
      return /['"][^'"]*gamesReport\/pdf(?:\/index)?['"]/.test(source);
    });
    expect(importers.map(([path]) => path)).toEqual(['./gamesReportPdfLoader.ts']);
    const loader = SOURCES['./gamesReportPdfLoader.ts'];
    expect(loader).toContain("await import('./pdf')");
    expect(staticImports(loader)).not.toContain('./pdf');
  });

  it('never comes in with the dialog: it does not reach @react-pdf', () => {
    const packages = packagesReached('./GamesReportDialog.tsx');
    expect([...packages].filter((name) => name.startsWith('@react-pdf'))).toEqual([]);
    // The selected games' dialog neither, though its report draws each game's own pages.
    expect([...packagesReached('./SelectedGamesReportDialog.tsx')].filter((name) => name.startsWith('@react-pdf'))).toEqual([]);
    expect(packagesReached('./SelectedGamesReportDialog.tsx').has('react')).toBe(true);
    // The walk finds what it should: the report maker itself does reach @react-pdf.
    expect(packagesReached('./pdf/index.ts').has('@react-pdf/renderer')).toBe(true);
    expect(packagesReached('./GamesReportDialog.tsx').has('react')).toBe(true);
  });
});
