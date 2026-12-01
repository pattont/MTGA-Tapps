import { describe, expect, it } from 'vitest';
import { matchOutcome, matchScore } from './matchResult';

describe('a match result', () => {
  it('takes a stored result that agrees with the games', () => {
    expect(matchOutcome({ match_result: 'win', match_wins: 2, match_losses: 1 }, null)).toBe('win');
    expect(matchScore({ match_result: 'win', match_wins: 2, match_losses: 1 })).toEqual({ score: '2–1', note: null });
  });

  it('takes a stored result that disagrees, and says the match ended early', () => {
    // Won game 1, then quit at the sideboard screen: games 1–0, match lost.
    const row = { match_result: 'loss', match_wins: 1, match_losses: 0 };
    expect(matchOutcome(row, 'win')).toBe('loss');
    expect(matchScore(row)).toEqual({ score: '1–0', note: 'Match lost: it ended early.' });
    expect(matchScore({ match_result: 'win', match_wins: 0, match_losses: 1 }).note).toBe('Match won: it ended early.');
    expect(matchScore({ match_result: 'loss', match_wins: 1, match_losses: 1 }).note).toBe('Match lost: it ended early.');
  });

  it('reads by the games with none stored, as before', () => {
    expect(matchOutcome({ match_result: null, match_wins: 1, match_losses: 0 }, null)).toBe('win');
    expect(matchOutcome({ match_wins: 0, match_losses: 2 }, null)).toBe('loss');
    // Level, or a match still being played at 0–0: the row's own outcome.
    expect(matchOutcome({ match_wins: 1, match_losses: 1 }, 'draw')).toBe('draw');
    expect(matchOutcome({ match_wins: 0, match_losses: 0 }, null)).toBeNull();
    expect(matchScore({ match_wins: 1, match_losses: 0 })).toEqual({ score: '1–0', note: null });
  });

  it('ignores a value it does not know', () => {
    expect(matchOutcome({ match_result: 'maybe', match_wins: 1, match_losses: 0 }, null)).toBe('win');
  });
});
