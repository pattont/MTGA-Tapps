import { expect, it } from 'vitest';
import { gameRow } from './gamesReport/testRows';
import { rowsInView } from './gamesReport/viewRows';
import { gamesRouteHash, parseGamesRoute } from './routes';
import { readSearch } from './gameSearch';

it('round trips a combined game search and keeps just the matching game before rollup', () => {
  const search = { minTurns: '3', maxTurns: '3', find: 'Fox & Cat', status: 'screw', seat: 'draw', mull: 'zero', result: 'loss' };
  expect(parseGamesRoute(gamesRouteHash({ search }))?.filters.search).toEqual(search);
  const row = gameRow(1, { opponent_commanders: ['Fox & Cat'], total_turns: 3, is_flood: false,
    is_screw: true, went_first: 0, mulligans: 0, outcome: 'loss' });
  expect(rowsInView([row, { ...row, total_turns: 4 }, { ...row, mulligans: null },
    { ...row, total_turns: null }, { ...row, went_first: null }, { ...row, is_flood: true }], { quick: 'all', search })).toEqual([row]);
  expect(readSearch(new URLSearchParams('minTurns=-1&seat=constructor'))).toBeUndefined();
});
