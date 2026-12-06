import { describe, expect, it } from 'vitest';
import {
  attachedText,
  deleteResultText,
  expandPicked,
  gameSelectionText,
  keepListed,
  matchGroups,
  pickAll,
  selectionTally,
  toggleGame,
} from './editSelection';

const rows = [
  { game_id: 'g1', match_id: 'm1' },
  { game_id: 'g2', match_id: 'm1' },
  { game_id: 'g3', match_id: 'm1' },
  { game_id: 'x1', match_id: 'm2' },
  { game_id: 'solo', match_id: null },
];

describe('edit mode selection', () => {
  it('ticks and unticks a whole match from any of its games', () => {
    const groups = matchGroups(rows);
    let picked = toggleGame(new Set(), 'g2', groups);
    expect([...expandPicked(picked, groups)].sort()).toEqual(['g1', 'g2', 'g3']);
    picked = toggleGame(picked, 'g3', groups);
    expect(expandPicked(picked, groups).size).toBe(0);
    picked = toggleGame(picked, 'solo', groups);
    expect([...expandPicked(picked, groups)]).toEqual(['solo']);
  });

  it('adds a page and keeps only what is still listed', () => {
    const picked = pickAll(new Set(['g1']), ['x1', 'solo']);
    expect([...picked].sort()).toEqual(['g1', 'solo', 'x1']);
    expect([...keepListed(picked, ['x1'])]).toEqual(['x1']);
  });

  it('counts the games, the Best-of-3 matches among them and the games the filters hide', () => {
    const games = [
      { game_id: 'g1', match_id: 'm1', best_of: 3 },
      { game_id: 'g2', match_id: 'm1', best_of: 3 },
      { game_id: 'g3', match_id: 'm1', best_of: 3 },
      { game_id: 'x1', match_id: 'm2', best_of: 1 },
      { game_id: 'solo', match_id: null },
    ];
    expect(selectionTally(games, new Set(['x1', 'solo']), ['x1', 'solo'])).toEqual({ games: 2, matches: 0, hidden: 0 });
    // g3 is out of view: its match goes whole, so it is counted as hidden.
    expect(selectionTally(games, new Set(['g1', 'g2', 'g3', 'x1']), ['g1', 'g2', 'x1'])).toEqual({ games: 4, matches: 1, hidden: 1 });
  });

  it('says how many games are selected and the Best-of-3 matches among them', () => {
    expect(gameSelectionText({ games: 1, matches: 0, hidden: 0 })).toEqual({ count: '1 game selected', added: null });
    expect(gameSelectionText({ games: 5, matches: 2, hidden: 0 })).toEqual({
      count: '5 games selected',
      added: 'Includes 2 Best-of-3 matches',
    });
    expect(gameSelectionText({ games: 3, matches: 1, hidden: 1 }).added).toBe(
      'Includes 1 Best-of-3 match, and 1 game of it the filters hide',
    );
    expect(gameSelectionText({ games: 6, matches: 2, hidden: 2 }).added).toBe(
      'Includes 2 Best-of-3 matches, and 2 games of them the filters hide',
    );
  });

  it('names what goes with the games, or nothing', () => {
    expect(attachedText({ notes: 0, bookmarks: 0, ai_answers: 0 })).toBeNull();
    expect(attachedText({ notes: 2, bookmarks: 1, ai_answers: 1, reasons: 0 })).toBe(
      'your notes and tags on 2 games, 1 replay bookmark and 1 saved AI Coach answer',
    );
    expect(attachedText({ notes: 0, bookmarks: 0, ai_answers: 0, sideboard_plans: 1 })).toBe('1 sideboard plan');
  });

  it('words the result line with the backup', () => {
    const backup = { name: 'pre-delete.tappsbackup', path: '/x/pre-delete.tappsbackup' };
    expect(deleteResultText({ ok: true, deleted: { games: 3, matches: 1, sessions: 1 }, backup }, 'games')).toBe(
      'Deleted 3 games. A backup was saved first: pre-delete.tappsbackup.',
    );
    expect(
      deleteResultText({ ok: true, deleted: { games: 1, matches: 1, sessions: 1, decks: 1 }, backup }, 'decks'),
    ).toBe('Deleted 1 deck and its 1 game. A backup was saved first: pre-delete.tappsbackup.');
  });
});
