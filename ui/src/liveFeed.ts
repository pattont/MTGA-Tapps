import type { LiveEventRow, LiveNow } from './api';

/** Merge a delta poll into the feed by row id. The server re-serves a short
    tail of already-sent rows so corrections patched in place after the fact
    (an "[ID: N]" target resolving to its card) replace the stale line.
    Returns `current` untouched when nothing changed, so React skips the
    re-render on quiet polls. */
export function mergeEvents(current: LiveEventRow[], incoming: LiveEventRow[]): LiveEventRow[] {
  if (current.length === 0) {
    return incoming;
  }
  const lastId = current[current.length - 1].id;
  const byId = new Map(incoming.map((row) => [row.id, row]));
  let changed = false;
  const updated = current.map((row) => {
    const replacement = byId.get(row.id);
    if (replacement && JSON.stringify(replacement) !== JSON.stringify(row)) {
      changed = true;
      return replacement;
    }
    return row;
  });
  const appended = incoming.filter((row) => row.id > lastId);
  if (appended.length === 0 && !changed) {
    return current;
  }
  return [...(changed ? updated : current), ...appended];
}

export function frozenScoreboard(
  previous: LiveNow | null,
  after: LiveNow,
  events: LiveEventRow[],
): LiveNow | null {
  const same = previous?.game_id === after.game_id;
  const base = after.last_game_frozen ? after : same ? previous : null;
  if (!base) return null;
  const tail = [...events].reverse().find((row) => row.player_life !== null || row.opponent_life !== null);
  return {
    ...base,
    player_colors: base.player_colors || after.player_colors,
    opponent_colors: base.opponent_colors || after.opponent_colors,
    player_life: tail?.player_life ?? (same ? previous?.player_life : null) ?? base.player_life,
    opponent_life: tail?.opponent_life ?? (same ? previous?.opponent_life : null) ?? base.opponent_life,
  };
}
