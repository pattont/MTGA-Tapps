import { expect, it } from 'vitest';
import type { LiveNow, LiveEventRow } from './api';
import { frozenScoreboard, mergeEvents } from './liveFeed';

const row = { id: 10, text: 'same', actor_role: 'player', player_life: 6, opponent_life: 8 } as LiveEventRow;

it('keeps distinct duplicates and corrects the actor even with identical text', () => {
  const previous = [row];
  expect(mergeEvents(previous, [{ ...row }])).toBe(previous);
  const corrected = { ...row, actor_role: 'opponent' };
  const repeated = { ...row, id: 11 };
  expect(mergeEvents(previous, [corrected, repeated])).toEqual([corrected, repeated]);
});

it('returns from a hidden tab to the game the server actually froze', () => {
  const old = { game_id: 'old', deck_name: 'Deck A', player_life: 20 } as LiveNow;
  const next = { game_id: 'new', deck_name: 'Deck B', last_game_frozen: true } as LiveNow;
  expect(frozenScoreboard(old, next, [row])).toMatchObject({
    game_id: 'new',
    deck_name: 'Deck B',
    player_life: 6,
    opponent_life: 8,
  });
  expect(frozenScoreboard(old, { ...next, last_game_frozen: false }, [])).toBeNull();
});

it('refreshes the frozen deck without losing the final life totals on a quiet poll', () => {
  const frozen = { game_id: 'g1', last_game_frozen: true, player_life: 10, opponent_life: 9 } as LiveNow;
  const previous = frozenScoreboard(null, frozen, [{ ...row, opponent_life: 0 }]);
  expect(frozenScoreboard(previous, { ...frozen, opponent_deck: 'New name' }, [])).toMatchObject({
    player_life: 6, opponent_life: 0, opponent_deck: 'New name',
  });
  expect(frozenScoreboard(previous, { ...frozen, game_id: 'g2' }, [])).toMatchObject({
    player_life: 10, opponent_life: 9,
  });
});
