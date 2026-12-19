import type { GameTimelineRow } from './api';
import { endReason } from './share/endReason';

export function timelineEnding(reason?: string | null, outcome?: string | null) {
  const result = outcome === 'win' || outcome === 'loss' || outcome === 'draw' ? outcome : 'unknown';
  return endReason(reason, result)?.text ?? null;
}

export type Density = 'standard' | 'highlights' | 'detailed';

export function included(row: GameTimelineRow, density: Density) {
  if (density === 'detailed') return true;
  const type = row.event_type || '';
  if (density === 'highlights')
    return ['cast', 'attack', 'block', 'zone', 'life_gain', 'life_loss', 'stack_fail', 'counter'].includes(type);
  return !row.detail || ['block', 'counter', 'attach', 'token'].includes(type);
}

const prefix = /^\s*\[([\d:]+)\]\s*/;
function groupKey(row: GameTimelineRow): string | null {
  const t = prefix.exec(row.text)?.[1];
  if (!t) return null;
  const type = row.event_type || '';
  if (type === 'combat_damage') return 'combat:' + t;
  if (type === 'stack_resolve') return 'stack:' + t;
  if (type === 'token' || type === 'draw' || type === 'zone' || type === 'counter') {
    return [type, row.actor_role, row.text].join(':');
  }
  return null;
}

/** Collapse for display only. Every original row remains inside the disclosure. */
export function actionGroups(events: GameTimelineRow[], compact: boolean) {
  const groups: GameTimelineRow[][] = [];
  let previous: string | null = null;
  for (const row of events) {
    const key = compact && groupKey(row);
    if (key && key === previous) groups[groups.length - 1].push(row);
    else groups.push([row]);
    previous = key || null;
  }
  return groups;
}

export function groupTitle(rows: GameTimelineRow[]) {
  const first = rows[0];
  if (first.event_type === 'combat_damage') {
    return (
      'Combat · ' +
      rows
        .map(
          (row) =>
            row.text
              .replace(prefix, '')
              .replace(/^Combat: /, '')
              .replace(/^\[([^\]]+)\]/, '$1')
              .split(' damage to ')[0],
        )
        .join(' · ')
    );
  }
  if (first.event_type?.startsWith('stack_'))
    return (
      'Resolved in order · ' +
      rows.map((row) => row.text.match(/Stack: \[([^\]]+)\]/)?.[1] ?? 'Ability').join(' → ')
    );
  const actor = first.actor_role === 'player' ? 'You' : first.actor_role === 'opponent' ? 'Opponent' : '';
  const body = first.text.replace(prefix, '').replace(/^(You|Opponent): /, '');
  return [actor, body, '×' + rows.length].filter(Boolean).join(' ');
}
