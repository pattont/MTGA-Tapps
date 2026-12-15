import { expect, it } from 'vitest';
import { versionChanges } from './versionDiff';

it('cancels reversions and supports a backwards comparison', () => {
  const rows = [
    { added: [], removed: [] },
    { added: ['2x Island'], removed: ['2x Opt'] },
    { added: ['2x Opt'], removed: ['1x Island', '1x Shock'] },
  ].map((changes, version) => ({ ...changes, version, games: 1, wins: 1, losses: 0, win_rate: 100, first_played: null, last_played: null }));
  expect(versionChanges(rows, null)[2]).toEqual([['Opt', 2], ['Island', -1], ['Shock', -1]]);
  expect(versionChanges(rows, 1)[1]).toEqual([]);
  expect(versionChanges(rows, 0)[2]).toEqual([['Island', 1], ['Shock', -1]]);
  expect(versionChanges(rows, 2)[0]).toEqual([['Shock', 1], ['Island', -1]]);
});
