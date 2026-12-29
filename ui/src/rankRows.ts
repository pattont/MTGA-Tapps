import type { RankProgressRow } from './api';

export function normalizedRankRows(rows: RankProgressRow[]): RankProgressRow[] {
  const normalized: RankProgressRow[] = [];
  rows.forEach((row) => {
    if (row.rank_class === 'Mythic') {
      normalized.push(row);
      return;
    }
    const previous = normalized[normalized.length - 1];
    const sameTier =
      previous?.rank_class === row.rank_class && previous?.rank_level === row.rank_level;
    const sameRecord =
      sameTier &&
      previous.matches_won === row.matches_won &&
      previous.matches_lost === row.matches_lost;
    const advancedByWin =
      previous !== undefined &&
      sameTier &&
      row.rank_step === 0 &&
      row.matches_won !== null &&
      previous.matches_won !== null &&
      row.matches_won > previous.matches_won &&
      row.matches_lost === previous.matches_lost;
    const displayStep =
      row.raw_step !== null && row.raw_step !== undefined
        ? row.raw_step
        : row.rank_step > 0
          ? Math.min(row.rank_steps, row.rank_step + 1)
          : sameRecord
            ? previous?.rank_step ?? 0
            : advancedByWin
              ? 1
              : 0;
    normalized.push({
      ...row,
      rank_step: displayStep,
      rank_score: row.rank_score + (displayStep - row.rank_step),
      rank_label: `${row.rank_class} ${row.rank_level} (${displayStep}/${row.rank_steps})`,
    });
  });
  return normalized;
}

export type RankScale = 'climb' | 'full' | 'percentile' | 'place';
const classes = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Mythic'];
const top = 120;

function division(score: number) {
  return score === top ? 'Mythic' : `${classes[Math.floor(score / 24)]} ${4 - Math.floor(score % 24 / 6)}`;
}

function ladderTicks(values: number[], full: boolean) {
  if (full) return classes.map((label, i) => ({ value: i * 24, label }));
  const low = Math.min(114, Math.floor(Math.min(...values) / 6) * 6);
  const high = Math.max(low + 6, Math.ceil(Math.max(...values) / 6) * 6);
  if (high - low === 6) {
    return [0, 2, 4, 6].map(step => ({
      value: low + step, label: step === 0 || step === 6 ? division(low + step) : `${step}/6`,
    }));
  }
  // Thin the labels on long climbs, always keeping both endpoints.
  const intervals = Math.min(6, (high - low) / 6);
  return Array.from({ length: intervals + 1 }, (_, i) => {
    const value = low + 6 * Math.round((high - low) * i / intervals / 6);
    return { value, label: division(value) };
  });
}

export function rankPlot(rows: RankProgressRow[], scale: RankScale) {
  const place = scale === 'place';
  if (place || scale === 'percentile') {
    // Leaderboard places improve downwards numerically. Never mix them with percentages.
    const samples = rows.filter(row => row.rank_class === 'Mythic' && (place
      ? (row.mythic_rank ?? 0) > 0
      : !row.mythic_rank && row.mythic_percentile != null));
    const values = samples.map(row => place ? -row.mythic_rank! : row.mythic_percentile!);
    const max = Math.max(...values);
    const low = Math.min(Math.min(...values), max - 1);
    const intervals = Math.min(4, max - low);
    const ticks = Array.from({ length: intervals + 1 }, (_, i) => {
      const value = low + Math.round((max - low) * i / intervals);
      return { value, label: place ? `#${-value}` : `${value}%` };
    });
    return { samples, values, ticks, promotions: [] as number[] };
  }
  const values = rows.map(row => Math.max(0, Math.min(top, row.rank_score)));
  const promotions = rows.flatMap((row, i) => i && (
    classes.indexOf(row.rank_class) > classes.indexOf(rows[i - 1].rank_class)
    || (row.rank_class === rows[i - 1].rank_class && row.rank_level < rows[i - 1].rank_level)
  ) ? [i] : []);
  return { samples: rows, values, ticks: ladderTicks(values, scale === 'full'), promotions };
}
