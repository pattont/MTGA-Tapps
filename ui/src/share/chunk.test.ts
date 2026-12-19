/**
 * The game report's PDF maker (`share/pdf/index.ts`, with @react-pdf and its
 * fonts) is reached only through `pdfLoader.ts`'s dynamic `import()`, so the
 * Share dialog and the game page never load it. The dialog may use the
 * report's pure modules (theme, layout, the AI Coach answer's row shape), never
 * one that draws. Read from the sources.
 */
import { describe, expect, it } from 'vitest';

const SOURCES = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const STATIC_IMPORT = /^\s*(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]/gm;

function staticImports(source: string): string[] {
  return [...source.matchAll(STATIC_IMPORT)].filter((match) => !/^\s*(?:import|export)\s+type\b/.test(match[0])).map((match) => match[1]);
}

/** A glob key ("./pdf/model.ts", "../api.ts") for a relative import from `from`, or null for a package. */
function resolve(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  // Segments relative to this folder: "./ShareDialog.tsx" is [], "../api.ts" is [".."].
  const parts = from.split('/').slice(0, -1).filter((piece) => piece !== '.');
  for (const piece of spec.split('/')) {
    if (piece === '.') continue;
    if (piece === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop();
    else parts.push(piece);
  }
  const joined = parts.join('/');
  // A path that leaves this folder and comes back ("../share/pdf/turns") is one of ours.
  const base = joined.startsWith('../share/') ? `./${joined.slice('../share/'.length)}` : joined.startsWith('..') ? joined : `./${joined}`;
  for (const ending of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
    if (SOURCES[`${base}${ending}`] !== undefined) return `${base}${ending}`;
  }
  return null;
}

/** Every package a module reaches through static imports, and the modules on the way. */
function reach(start: string): { packages: Set<string>; modules: Set<string> } {
  const modules = new Set<string>();
  const packages = new Set<string>();
  const todo = [start];
  while (todo.length) {
    const key = todo.pop()!;
    if (modules.has(key)) continue;
    modules.add(key);
    for (const spec of staticImports(SOURCES[key] ?? '')) {
      const next = resolve(key, spec);
      if (next) todo.push(next);
      else if (!spec.startsWith('.')) packages.add(spec);
    }
  }
  return { packages, modules };
}

describe('the game report PDF chunk', () => {
  it('is imported by the loader alone, and only dynamically', () => {
    const importers = Object.entries(SOURCES).filter(([path, source]) => {
      if (path.startsWith('./pdf/')) return false;
      if (path.startsWith('./')) return /['"]\.\/pdf(?:\/index)?['"]/.test(source);
      return /['"][^'"]*share\/pdf(?:\/index)?['"]/.test(source);
    });
    expect(importers.map(([path]) => path)).toEqual(['./pdfLoader.ts']);
    const loader = SOURCES['./pdfLoader.ts'];
    expect(loader).toContain("await import('./pdf')");
    expect(staticImports(loader)).not.toContain('./pdf');
  });

  it('never comes in with the Share dialog, the game page or the Review page, AI Coach included', () => {
    for (const start of ['./ShareDialog.tsx', '../components/GameDetailPage.tsx', '../review/ReviewPage.tsx']) {
      const { packages, modules } = reach(start);
      expect([...packages].filter((name) => name.startsWith('@react-pdf')), start).toEqual([]);
      expect([...modules].filter((key) => /\/pdf\/(?:index|Report|ReviewPages|reviewParts|PageOne|TurnPages|parts)\.tsx?$/.test(key)), start).toEqual([]);
    }
    // The walk finds what it should: the report maker itself does reach @react-pdf.
    expect(reach('./pdf/index.ts').packages.has('@react-pdf/renderer')).toBe(true);
    expect(reach('../components/GameDetailPage.tsx').modules.size).toBeGreaterThan(30);
    // The Review page's recap draws the game page's Timeline, not the report's turn table.
    expect(reach('../review/ReviewPage.tsx').modules.has('../components/TimelineList.tsx')).toBe(true);
    expect(reach('../review/ReviewPage.tsx').modules.has('./pdf/turns.ts')).toBe(false);
    // The Share dialog itself stays a lazy chunk from both pages.
    expect(reach('../review/ReviewPage.tsx').modules.has('./ShareDialog.tsx')).toBe(false);
    expect(reach('../components/GameDetailPage.tsx').modules.has('./ShareDialog.tsx')).toBe(false);
    // The dialog does read the saved AI Coach answer, through the AI section's own request.
    expect(reach('./ShareDialog.tsx').modules.has('../ai/aiApi.ts')).toBe(true);
  });
});

it('keeps secondary pages out of the initial dashboard imports', () => {
  const { modules } = reach('../App.tsx');
  expect(modules).toContain('../components/AppShell.tsx');
  for (const page of [
    'DeckManagerPage', 'DeckFinderPage', 'SettingsPage', 'StreamKitSettings',
    'LiveLogPage', 'MatchupPage', 'DeckDetailPage', 'GameDetailPage',
  ]) {
    expect(modules).not.toContain(`../components/${page}.tsx`);
  }
  expect(modules).not.toContain('../review/ReviewPage.tsx');
});
