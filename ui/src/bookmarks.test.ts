import { describe, expect, it } from 'vitest';
import {
  BOOKMARK_NOTE_MAX,
  bookmarkCountText,
  bookmarkReplayHash,
  bookmarkTimeText,
  bookmarkWhenText,
  cleanBookmarkNote,
  sortBookmarks,
} from './bookmarks';
import { parseReplayRoute } from './routes';

describe('bookmark words and links', () => {
  it('cleans a note as the server stores it', () => {
    expect(cleanBookmarkNote('  Swung  with\nall three ')).toBe('Swung with all three');
    expect(cleanBookmarkNote('   ')).toBeNull();
    expect(cleanBookmarkNote(null)).toBeNull();
    expect(cleanBookmarkNote('x'.repeat(300))).toHaveLength(BOOKMARK_NOTE_MAX);
  });

  it('words counts, times and turns', () => {
    expect(bookmarkCountText(1)).toBe('1 bookmark');
    expect(bookmarkCountText(3)).toBe('3 bookmarks');
    expect(bookmarkTimeText(64.9)).toBe('1:04');
    expect(bookmarkTimeText(3725)).toBe('1:02:05');
    expect(bookmarkTimeText(null)).toBeNull();
    expect(bookmarkWhenText({ turn: 4, t: 62 })).toBe('Turn 4 · 1:02');
    expect(bookmarkWhenText({ turn: 4, t: null })).toBe('Turn 4');
    expect(bookmarkWhenText({ turn: null, t: null })).toBe('Before turn 1');
  });

  it('links to the moment, or to its turn when the row is gone', () => {
    const back = '#/game/g1';
    expect(parseReplayRoute(bookmarkReplayHash('g1', { row_id: 55, step: 2, turn: 4 }, back))).toEqual({
      gameId: 'g1',
      at: null,
      row: 55,
      step: 2,
      turn: 4,
      returnHash: back,
    });
    expect(bookmarkReplayHash('g1', { row_id: null, step: 3, turn: 4 })).toBe('#/replay/g1?turn=4');
  });

  it('sorts by turn, then time, then age', () => {
    const rows = [
      { id: 3, turn: 2, t: 10 },
      { id: 1, turn: 5, t: 1 },
      { id: 2, turn: 2, t: 10 },
      { id: 4, turn: null, t: null },
    ];
    expect(sortBookmarks(rows).map((row) => row.id)).toEqual([4, 2, 3, 1]);
  });
});
