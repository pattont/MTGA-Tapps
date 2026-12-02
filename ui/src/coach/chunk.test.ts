/**
 * The coach report's PDF maker (`coach/pdf/index.ts`, with @react-pdf and its
 * fonts, about 1.3 MB) is reached only through `coachPdfLoader.ts`'s dynamic
 * `import()`, so it stays out of the page's own chunk. Read from the sources.
 */
import { describe, expect, it } from 'vitest';

const SOURCES = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const STATIC_IMPORT = /^\s*(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]/gm;

function staticImports(source: string): string[] {
  return [...source.matchAll(STATIC_IMPORT)].filter((match) => !/^\s*(?:import|export)\s+type\b/.test(match[0])).map((match) => match[1]);
}

describe('the coach PDF chunk', () => {
  it('is imported by the loader alone, and only dynamically', () => {
    const importers = Object.entries(SOURCES).filter(([path, source]) => {
      if (path.startsWith('./pdf/')) return false;
      // Beside it in coach/ the folder is './pdf'; anywhere else its path names coach/pdf.
      if (path.startsWith('./')) return /['"]\.\/pdf(?:\/index)?['"]/.test(source);
      return /['"][^'"]*coach\/pdf(?:\/index)?['"]/.test(source);
    });
    expect(importers.map(([path]) => path)).toEqual(['./coachPdfLoader.ts']);
    const loader = SOURCES['./coachPdfLoader.ts'];
    expect(loader).toContain("await import('./pdf')");
    expect(staticImports(loader)).not.toContain('./pdf');
  });

  it('keeps @react-pdf out of every module outside the two report folders', () => {
    const outside = Object.entries(SOURCES).filter(
      ([path, source]) =>
        !/\/pdf\//.test(path.replace(/^\.\//, '../coach/')) && staticImports(source).some((name) => name.startsWith('@react-pdf')),
    );
    expect(outside.map(([path]) => path)).toEqual([]);
  });
});
