import type { DeckVersionRow } from './api';

/** Sum the existing adjacent changes and cancel copies that were put back. */
export function versionDiff(rows: DeckVersionRow[], from: number, to: number) {
  const changes = new Map<string, number>();
  for (const row of rows.slice(Math.min(from, to) + 1, Math.max(from, to) + 1)) {
    for (const field of ['added', 'removed'] as const) {
      const sign = (field === 'added' ? 1 : -1) * (from < to ? 1 : -1);
      for (const line of row[field]) {
        const parts = /^(\d+)x (.+)$/.exec(line);
        if (!parts) return null;
        const [, copies, name] = parts;
        changes.set(name, (changes.get(name) ?? 0) + sign * Number(copies));
      }
    }
  }
  return [...changes].filter(([, n]) => n !== 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
