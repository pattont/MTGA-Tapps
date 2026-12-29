import { describe, expect, it } from 'vitest';
import { metaRate, strongestDeck } from './personalMeta';

describe('personal meta', () => {
  it('uses only decided games in the rate', () => {
    expect(metaRate({ games: 7, wins: 3, losses: 2 })).toBe(60);
    expect(metaRate({ games: 2, wins: 0, losses: 0 })).toBeNull();
  });
  it('chooses the strongest sufficiently sampled named deck', () => {
    expect(strongestDeck([
      { deck: 'Small', formats: ['Play'], games: 4, wins: 4, losses: 0 },
      { deck: 'Steady', formats: ['Play'], games: 8, wins: 5, losses: 3 },
      { deck: 'Strong', formats: ['Play'], games: 7, wins: 5, losses: 1 },
      { deck: '(unknown)', formats: ['Play'], games: 8, wins: 8, losses: 0 },
    ], 5)?.deck).toBe('Strong');
  });
});
