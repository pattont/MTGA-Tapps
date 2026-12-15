import { expect, it } from 'vitest';
import { recapOf } from './seasonRecap';
import type { RankProgressRow } from './api';

it('uses only the chosen season and drops all game identifiers and deck names', () => {
  const ranked_season_summary = { season_ordinal: 8, wins: 5, losses: 3, matches: 8, win_rate: 62.5, longest_win: 3, longest_loss: 2 };
  const rank_progress = [1, 3, 2, 5].map((score) => ({
    rank_class: 'Gold', rank_level: 1, rank_step: score, raw_step: score, rank_steps: 6, rank_score: score,
    deck_name: 'private', game_id: 'private', season_ordinal: score === 5 ? 7 : 8,
  } as RankProgressRow));
  const card = recapOf({ ranked_season_summary, rank_progress });
  expect(card).toMatchObject({ record: '5–3', peak: 'Gold 1 (3/6)', scores: [1, 3, 2] });
  expect(JSON.stringify(card)).not.toContain('private');
  expect(recapOf({})).toBeNull();
});
