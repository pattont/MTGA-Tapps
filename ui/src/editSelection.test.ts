import { describe, expect, it } from 'vitest';
import {
  attachedText,
  deleteResultText,
  expandPicked,
  gameSelectionText,
  keepListed,
  matchGroups,
  pickAll,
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

  it('says how many games the matches pulled in', () => {
    expect(gameSelectionText(1, 1)).toEqual({ count: '1 game selected', added: null });
    expect(gameSelectionText(3, 1)).toEqual({
      count: '3 games selected',
      added: '2 games added from their Best-of-3 matches',
    });
    expect(gameSelectionText(2, 1).added).toBe('1 game added from its Best-of-3 match');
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
