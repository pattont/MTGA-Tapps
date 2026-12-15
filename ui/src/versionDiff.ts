import type { DeckVersionRow } from './api';

type Changes = [string, number][] | null;

function addChanges(net: Map<string, number>, row: DeckVersionRow, direction: number) {
  for (const field of ['added', 'removed'] as const) {
    const sign = field === 'added' ? direction : -direction;
    for (const line of row[field]) {
      const parts = /^(\d+)x (.+)$/.exec(line);
      if (!parts) return false;
      const [, copies, name] = parts;
      const count = (net.get(name) ?? 0) + sign * Number(copies);
      if (count) net.set(name, count);
      else net.delete(name);
    }
  }
  return true;
}

/** Rows arrive in registration order. Walk outward from a fixed baseline once
 * per side, undoing each later version's changes on the way back. */
export function versionChanges(rows: DeckVersionRow[], baseline: number | null): Changes[] {
  const changes: Changes[] = rows.map(() => []);
  function walk(start: number, step: number) {
    const net = new Map<string, number>();
    let known = true;
    for (let i = start + step; i >= 0 && i < rows.length; i += step) {
      if (baseline === null) net.clear();
      const delta = rows[step > 0 ? i : i + 1];
      known = (baseline === null || known) && addChanges(net, delta, step);
      changes[i] = known
        ? [...net].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        : null;
    }
  }
  walk(baseline ?? 0, 1);
  if (baseline !== null) walk(baseline, -1);
  return changes;
}
