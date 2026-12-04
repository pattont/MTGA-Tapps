import { describe, expect, it } from 'vitest';
import type { GameDetail, MatchGameRow } from '../api';
import { matchChoiceOf, matchFileBase, matchGameLine, matchGameWord, matchResultText } from './matchReport';

function row(n: number, outcome: string | null): MatchGameRow {
  return { game_id: `g${n}`, game_number: n, outcome, started_at: `2026-08-12T21:0${n}:00`, duration_seconds: 600, total_turns: 8 };
}

function detail(bestOf: number, number: number | null, games: MatchGameRow[]): Pick<GameDetail, 'game' | 'match_games'> {
  return { game: { game_id: `g${number ?? 1}`, game_number: number, best_of: bestOf } as GameDetail['game'], match_games: games };
}

describe('the This game | Whole match choice', () => {
  it('is offered for a Bo3 game with two or more recorded games', () => {
    const choice = matchChoiceOf(detail(3, 2, [row(1, 'win'), row(2, 'loss'), row(3, 'win')]));
    expect(choice?.gameText).toBe('Game 2 of 3');
    expect(choice?.gamesText).toBe('3 games');
    expect(choice?.games.map((game) => game.game_id)).toEqual(['g1', 'g2', 'g3']);
    expect(matchChoiceOf(detail(3, 1, [row(1, 'win'), row(2, 'win')]))?.gamesText).toBe('2 games');
  });

  it('is not offered for a Bo1 game, a Bo3 with one game recorded, or a game missing from its list', () => {
    expect(matchChoiceOf(detail(1, 1, []))).toBeNull();
    expect(matchChoiceOf(detail(1, 1, [row(1, 'win'), row(2, 'win')]))).toBeNull();
    expect(matchChoiceOf(detail(3, 1, [row(1, 'win')]))).toBeNull();
    expect(matchChoiceOf(detail(3, 1, []))).toBeNull();
    expect(matchChoiceOf({ game: detail(3, 1, []).game })).toBeNull();
    expect(matchChoiceOf(detail(3, 4, [row(1, 'win'), row(2, 'win')]))).toBeNull();
  });

  it('counts the game by its place when Arena gave no game number', () => {
    const games = [row(1, 'win'), { ...row(2, 'loss'), game_id: 'g9', game_number: null }];
    expect(matchChoiceOf({ game: { game_id: 'g9', game_number: null, best_of: 3 } as GameDetail['game'], match_games: games })?.gameText).toBe('Game 2 of 2');
  });

  it("names the match's file after the game's own, with -match", () => {
    expect(matchFileBase('izzet-spells-vs-mono-green-stompy-2026-08-12')).toBe('izzet-spells-vs-mono-green-stompy-2026-08-12-match');
  });
});

describe("the match summary's words", () => {
  it('says a won and a lost match with the game score', () => {
    expect(matchResultText(['win', 'loss', 'win'], 'win')).toEqual({ result: 'win', score: '2–1', headline: 'Match won 2–1', note: null });
    expect(matchResultText(['loss', 'loss'], 'loss')).toEqual({ result: 'loss', score: '0–2', headline: 'Match lost 0–2', note: null });
  });

  it('settles a match without a stored result by two game wins', () => {
    expect(matchResultText(['win', 'win'], null).headline).toBe('Match won 2–0');
    expect(matchResultText(['win', 'loss', 'loss'], undefined).headline).toBe('Match lost 1–2');
  });

  it('says only the game score for a match still level or not finished', () => {
    expect(matchResultText(['win', 'loss'], null)).toEqual({ result: null, score: '1–1', headline: 'Game score 1–1', note: null });
    expect(matchResultText(['win', 'draw'], null)).toEqual({ result: null, score: '1–0', headline: 'Game score 1–0', note: null });
    // Something the tracker never stores is not a result.
    expect(matchResultText(['win', 'loss'], 'odd').result).toBeNull();
  });

  it('says a match that ended early, when the stored result is not what the score shows', () => {
    expect(matchResultText(['win', 'loss'], 'loss')).toEqual({
      result: 'loss',
      score: '1–1',
      headline: 'Match lost',
      note: 'Game score 1–1: the match ended early.',
    });
    expect(matchResultText(['loss', 'win'], 'win').note).toBe('Game score 1–1: the match ended early.');
  });

  it('says each game on one line, and a game that could not be read', () => {
    expect(matchGameLine({ number: 1, outcome: 'win', side: 'play', turns: 9, available: true })).toBe('Game 1 · Won · on the play · 9 turns');
    expect(matchGameLine({ number: 2, outcome: 'loss', side: 'draw', turns: 1, available: true })).toBe('Game 2 · Lost · on the draw · 1 turn');
    // Turns are left out when the log disagrees with them (null), and the side when unknown.
    expect(matchGameLine({ number: 3, outcome: 'draw', side: null, turns: null, available: true })).toBe('Game 3 · Draw');
    expect(matchGameLine({ number: 3, outcome: 'loss', side: 'play', turns: 12, available: false })).toBe('Game 3 · Lost · details not available');
    expect(matchGameWord(null)).toBe('No result');
  });
});
