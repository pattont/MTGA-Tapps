import { describe, expect, it } from 'vitest';
import type { BrawlSummary, CommanderRow } from './api';
import {
  bestCommander,
  queuesToShow,
  recordInGames,
  recordText,
  winShare,
  worstOpponentCommander,
} from './brawlSummary';

const row = (commander: string, wins: number, losses: number): CommanderRow => ({
  commander,
  colors: 'G',
  games: wins + losses,
  wins,
  losses,
  win_rate: wins + losses ? (100 * wins) / (wins + losses) : null,
});

const queue = (format_label: string, wins: number, losses: number) => ({
  format_label,
  games: wins + losses,
  wins,
  losses,
  win_rate: wins + losses ? (100 * wins) / (wins + losses) : null,
});

describe('the Brawl summary', () => {
  it('names the commander with the best win rate, more games on a tie', () => {
    expect(bestCommander([row('A', 3, 3), row('B', 6, 2), row('C', 3, 1)])?.commander).toBe('B');
    // One lucky game does not outrank a commander with a real record.
    expect(bestCommander([row('Lucky', 1, 0), row('B', 6, 2)])?.commander).toBe('B');
    expect(bestCommander([row('Lucky', 1, 0), row('Short', 2, 1)])?.commander).toBe('Lucky');
    expect(bestCommander([])).toBeNull();
  });

  it('names the opponent commander you do worst against', () => {
    // 10–8 is a winning record however many losses it holds: 2–7 is the worst.
    const rows = [row('Faced most', 10, 8), row('Worst', 2, 7), row('Once', 0, 1)];
    expect(worstOpponentCommander(rows)?.commander).toBe('Worst');
    // Before anyone has five decided games: the one that beat you most.
    expect(worstOpponentCommander([row('A', 1, 2), row('B', 0, 1)])?.commander).toBe('A');
    expect(worstOpponentCommander([row('A', 4, 0)])).toBeNull();
  });

  it('writes records the way the rest of the dashboard does', () => {
    expect(recordText(21, 17)).toBe('21–17');
    expect(recordInGames(21, 17, 38)).toBe('21–17 in 38 games');
    expect(recordInGames(1, 0, 1)).toBe('1–0 in 1 game');
  });

  it('gives the queues a card only when more than one was played', () => {
    const summary = (queues: BrawlSummary['queues']): BrawlSummary => ({
      games: 0,
      wins: 0,
      losses: 0,
      win_rate: null,
      queues,
    });
    expect(queuesToShow(summary([queue('Brawl', 1, 0)]))).toEqual([]);
    expect(queuesToShow(summary([queue('Brawl', 1, 0), queue('Standard Brawl', 0, 0)]))).toEqual(
      [],
    );
    expect(
      queuesToShow(summary([queue('Brawl', 13, 11), queue('Brawl (Ranked)', 7, 2)])).map(
        (entry) => entry.format_label,
      ),
    ).toEqual(['Brawl', 'Brawl (Ranked)']);
  });

  it('has no bar without a decided game', () => {
    expect(winShare(0, 0)).toBeNull();
    expect(winShare(3, 1)).toBe(75);
  });
});
