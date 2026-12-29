import { describe, expect, it } from 'vitest';
import { gameRow } from './testRows';
import { rowsInView } from './viewRows';

describe('rowsInView', () => {
  it('keeps the format pill and opponent colors the table keeps', () => {
    const rows = [
      gameRow(1, { format_label: 'Standard Best-of-1 (Ranked)', opp_colors: 'UB' }),
      gameRow(2, { format_label: 'Historic Best-of-1', opp_colors: 'UB' }),
      gameRow(3, { format_label: 'Standard Best-of-3 (Ranked)', opp_colors: 'R' }),
    ];
    expect(rowsInView(rows, { quick: 'all' }).map((row) => row.game_id)).toEqual(['game-1', 'game-2', 'game-3']);
    expect(rowsInView(rows, { quick: 'standard' }).map((row) => row.game_id)).toEqual(['game-1', 'game-3']);
    expect(rowsInView(rows, { quick: 'standard', colors: 'UB' }).map((row) => row.game_id)).toEqual(['game-1']);
  });
});

it('restricts All Games and reports to the selected Formats queue, Limited group or set', () => {
  const rows = ['Standard Best-of-1 (Unranked)', 'Standard Best-of-1 (Ranked)', 'Sealed - A',
    'Sealed - B', 'Traditional Sealed - A'].map((format_label, i) => gameRow(i, { format_label }));
  const selected = (queue: string) => rowsInView(rows, { quick: 'all', queue });
  expect(selected(rows[0].format_label)).toEqual([rows[0]]);
  expect(selected('Sealed')).toEqual(rows.slice(2, 4));
  expect(selected('Sealed - B')).toEqual([rows[3]]);
});
