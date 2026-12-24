import type { FatigueRow, ScheduleRow } from './api';
import { LOW_SAMPLE, rateOf } from './matchups';
import type { GridCell } from './opponentGrid';

export type Counts = GridCell;
export type TimeGroup = Counts & { bucket: number };
export type Slot = TimeGroup & { weekday: number };
export interface HabitsData {
  cells: Slot[];
  playing: TimeGroup[];
}

export const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const periods = [
  ['Morning', '5am–noon'],
  ['Afternoon', 'noon–5pm'],
  ['Evening', '5pm–10pm'],
  ['Late Night', '10pm–5am'],
];
export const gameRanges = ['1–4', '5–9', '10–14', '15–19', '20+'];
export const timeRanges = ['0–29', '30–59', '60–89', '90–119', '120+'];

export function rate(row?: Counts) {
  return row ? rateOf(row.wins, row.losses).rate : null;
}

export function gameCount(n: number) {
  return n.toLocaleString() + (n === 1 ? ' game' : ' games');
}

export function record(row: Counts) {
  return `${row.wins}–${row.losses} in ${gameCount(row.games)}`;
}

export function small(row: Counts) {
  return row.wins + row.losses < LOW_SAMPLE;
}

export function total(rows: Counts[]) {
  return rows.reduce((sum, row) => ({
    games: sum.games + row.games, wins: sum.wins + row.wins, losses: sum.losses + row.losses,
  }), { games: 0, wins: 0, losses: 0 });
}

// Use unrounded rates to rank groups. Don't call a lone qualifying day the best.
export function highlights(days: ScheduleRow[], times: ScheduleRow[], groups: FatigueRow[]) {
  const ranked = days.filter(day => !small(day)).sort((a, b) => rate(b)! - rate(a)!);
  const busiest = [...times].sort((a, b) => b.games - a.games);
  const baseline = groups.find(row => row.bucket === 0 && !small(row));
  const later = groups.filter(row => row.bucket > 0 && !small(row)).sort((a, b) => rate(a)! - rate(b)!);
  const drop = baseline && later.length ? rate(baseline)! - rate(later[0])! : 0;
  return {
    best: ranked.length > 1 && rate(ranked[0]) !== rate(ranked[1]) ? ranked[0] : null,
    busiest: busiest[0]?.games > 0 && busiest[0].games !== busiest[1]?.games ? busiest[0] : null,
    dip: drop >= 0.05 ? { group: later[0], points: Number(drop.toFixed(1)) } : null,
  };
}

/** Leave space above and below the points, even for one bucket or a flat line. */
export function curveScale(rows: TimeGroup[]) {
  const rates = rows.map(rate).filter(value => value !== null);
  const low = Math.min(...rates);
  const high = Math.max(...rates);
  const pad = Math.max(3, (high - low) * 0.1);
  const min = rates.length ? Math.max(0, Math.floor((low - pad) / 5) * 5) : 0;
  const max = rates.length ? Math.min(100, Math.ceil((high + pad) / 5) * 5) : 100;
  return { min, max, y: (value: number) => 100 * (max - value) / (max - min) };
}
