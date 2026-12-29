import type { FormatRow } from './api';
import { boFormatLabel, formatHoursMinutes, formatTurnDuration } from './format';

export interface GroupedFormatRow extends FormatRow {
  sub_rows?: GroupedFormatRow[];
  /** Full label for a set whose row shows just the set code. */
  queue?: string;
}

const LIMITED_BASES = ['Premier Draft', 'Quick Draft', 'Traditional Draft', 'Traditional Sealed', 'Sealed'];

export function limitedBase(label: string) {
  return LIMITED_BASES.find(base => label === base || label.startsWith(`${base} - `));
}

export function formatGroup(label: string): 'Constructed' | 'Limited' {
  return limitedBase(label) || /\b(draft|sealed|cube)\b/i.test(label) ? 'Limited' : 'Constructed';
}

export function queueLabel(label: string) {
  return boFormatLabel(label).replace(/ \(Unranked\)$/, ' · Casual').replace(/ \(Ranked\)$/, ' · Ranked');
}

export function playedTime(seconds?: number | null) {
  return seconds != null && seconds >= 3600 ? formatHoursMinutes(seconds) : formatTurnDuration(seconds);
}

export function gameCount(count: number) {
  return `${count.toLocaleString()} ${count === 1 ? 'game' : 'games'}`;
}

export function formatTotals(rows: FormatRow[]) {
  let games = 0, wins = 0, losses = 0, seconds = 0, timed = 0;
  for (const row of rows) {
    games += row.games;
    wins += row.wins;
    losses += row.losses;
    seconds += row.duration_seconds ?? 0;
    timed += row.timed_games ?? 0;
  }
  const decided = wins + losses;
  return {
    games, wins, losses,
    win_rate: decided ? Math.round(1000 * wins / decided) / 10 : null,
    timed_games: timed,
    duration_seconds: timed ? seconds : null,
  };
}

/** Group sets before ranking queues. Never count both a parent and its sets. */
export function groupLimitedFormats(rows: FormatRow[]): GroupedFormatRow[] {
  const out: GroupedFormatRow[] = [];
  const sets = new Map<string, GroupedFormatRow[]>();
  for (const row of rows) {
    const base = limitedBase(row.format_label);
    if (!base) {
      out.push(row);
      continue;
    }
    const children = sets.get(base) ?? [];
    children.push({
      ...row,
      queue: row.format_label,
      format_label: row.format_label.slice(base.length + 3).trim() || base,
    });
    sets.set(base, children);
  }
  for (const [base, children] of sets) {
    out.push({
      ...formatTotals(children),
      format_label: base,
      raw_formats: children.map(row => row.raw_formats).join(', '),
      sub_rows: children.sort((a, b) => a.format_label.localeCompare(b.format_label)),
    });
  }
  return out;
}

/** Keep the same queues and colors when switching from games to time. */
export function formatMix(rows: FormatRow[]) {
  const ranked = [...rows].sort((a, b) => b.games - a.games || a.format_label.localeCompare(b.format_label));
  const parts = ranked.slice(0, 3).map(row => ({
    label: queueLabel(row.format_label), games: row.games, duration_seconds: row.duration_seconds,
  }));
  if (ranked.length > 3) {
    const { games, duration_seconds } = formatTotals(ranked.slice(3));
    parts.push({ label: 'Other queues', games, duration_seconds });
  }
  return parts;
}
