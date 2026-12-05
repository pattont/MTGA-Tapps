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
