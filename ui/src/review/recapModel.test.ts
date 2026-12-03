import { describe, expect, it } from 'vitest';
import type { GameDetail } from '../api';
import { arrowStepsRecap, changeText, gameRecap, keptLabel, recapStep, THEIR_CARDS_SHOWN } from './recapModel';
import { recapDetail } from './reviewFixture';

describe('gameRecap', () => {
  it('reads the kept hand, the turns, the life by turn, their cards and the note', () => {
    const recap = gameRecap(recapDetail(), { game_id: 'a1', player_deck_colors: 'BG', ended_turn: 3, outcome_reason: null, cards: { Forest: { image_url: 'https://cards.scryfall.io/forest.jpg', art_url: null, print: null } }, art: { player: null, opponent: null }, facts: {} });
    expect(recap.hand).toEqual({ kept: ['Forest', 'Llanowar Elves', 'Swamp', 'Cut Down', 'Forest', 'Mosswood Dreadknight'], label: 'Kept 6 after one mulligan' });
    expect(recap.images).toEqual({ Forest: 'https://cards.scryfall.io/forest.jpg' });
    expect(recap.turns.map((row) => [row.turn, row.whose])).toEqual([
      [1, 'you'],
      [2, 'them'],
      [3, 'you'],
    ]);
    // Spells first, then lands, then attacks.
    expect(recap.turns[0].you).toEqual([
      { kind: 'spell', names: ['Llanowar Elves'] },
      { kind: 'land', names: ['Forest'] },
    ]);
    expect(recap.turns[1].them).toEqual([{ kind: 'spell', names: ['Lightning Strike'] }, { kind: 'land', names: ['Mountain'] }]);
    expect(recap.turns[1].life).toEqual([17, 20]);
    expect(recap.turns[1].change).toEqual([-3, 0]);
    expect(recap.turns[2].you).toEqual([{ kind: 'attack', names: ['Llanowar Elves'] }]);
    expect(recap.life).toEqual([
      { turn: 0, you: 20, opp: 20 },
      { turn: 1, you: 20, opp: 20 },
      { turn: 2, you: 17, opp: 20 },
      { turn: 3, you: 17, opp: 19 },
    ]);
    // Nonland, most played first; a land and an unknown card are left out.
    expect(recap.theirCards).toEqual([
      { name: 'Lightning Strike', plays: 2 },
      { name: 'Monastery Swiftspear', plays: 1 },
    ]);
    expect(recap.noTurns).toBeNull();
    expect(recap.note).toBe('Should have held the removal.');
  });

  it('keeps the rest of the recap for a game with no log, and says why there is no table', () => {
    const recap = gameRecap({ ...recapDetail(), timeline: [] }, null);
    expect(recap.turns).toEqual([]);
    expect(recap.life).toEqual([]);
    expect(recap.noTurns).toBe('none');
    expect(recap.hand?.kept).toHaveLength(6);
    expect(recap.images).toEqual({});
  });

  it('draws no table from a log that runs past the game (another game’s events)', () => {
    const detail: GameDetail = { ...recapDetail(), game: { ...recapDetail().game, total_turns: 1 } };
    expect(gameRecap(detail, null).noTurns).toBe('other');
  });

  it('lists at most ten of their cards', () => {
    const many = Array.from({ length: 14 }, (_, index) => ({
      display_name: `Spell ${String(index).padStart(2, '0')}`,
      type_category: 'Instant',
      played_count: 1,
      drawn_count: 0,
      discarded_count: 0,
      milled_count: 0,
      exiled_count: 0,
    }));
    expect(gameRecap({ ...recapDetail(), opponent_cards: many }, null).theirCards).toHaveLength(THEIR_CARDS_SHOWN);
  });
});

describe('a turn’s attack', () => {
  it('names each attacker once, with how many attacked', () => {
    const detail = recapDetail();
    const timeline = [
      ...detail.timeline,
      ...[9, 10, 11].map((id) => ({ ...detail.timeline[7], id, text: '[1:20] You attacking [Opponent] with [Cadet (1/1)]' })),
    ];
    const recap = gameRecap({ ...detail, timeline }, null);
    expect(recap.turns[2].you).toEqual([{ kind: 'attack', names: ['Llanowar Elves', 'Cadet'], counts: [1, 3] }]);
  });
});

describe('the recap’s words', () => {
  it('says the mulligans in words', () => {
    expect(keptLabel(7, 0)).toBe('Kept 7');
    expect(keptLabel(6, 1)).toBe('Kept 6 after one mulligan');
    expect(keptLabel(5, 2)).toBe('Kept 5 after two mulligans');
    expect(keptLabel(7, null)).toBe('Kept 7');
  });

  it('writes a life change with its sign', () => {
    expect(changeText(0)).toBe('');
    expect(changeText(3)).toBe('+3');
    expect(changeText(-4)).toBe('−4');
  });
});

describe('recapStep', () => {
  const ids = ['a', 'b', 'c'];

  it('places the game in the list shown and names its neighbours', () => {
    expect(recapStep(ids, 'a', 0)).toEqual({ index: 0, position: '1 of 3', prev: null, next: 'b' });
    expect(recapStep(ids, 'b', 1)).toEqual({ index: 1, position: '2 of 3', prev: 'a', next: 'c' });
    expect(recapStep(ids, 'c', 2)).toEqual({ index: 2, position: '3 of 3', prev: 'b', next: null });
  });

  it('steps from where a game was once it left the list', () => {
    // "b" lost its last reason on the Reviewed tab: it was second.
    expect(recapStep(['a', 'c'], 'b', 1)).toEqual({ index: null, position: 'Not in this list (2 in it)', prev: 'a', next: 'c' });
    expect(recapStep([], 'b', 1)).toEqual({ index: null, position: 'Not in this list', prev: null, next: null });
  });
});

describe('arrowStepsRecap', () => {
  it('steps from buttons and the page, never from a text field', () => {
    const button = document.createElement('button');
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const combo = document.createElement('div');
    combo.setAttribute('role', 'combobox');
    expect(arrowStepsRecap(button)).toBe(true);
    expect(arrowStepsRecap(document.body)).toBe(true);
    expect(arrowStepsRecap(null)).toBe(true);
    expect(arrowStepsRecap(input)).toBe(false);
    expect(arrowStepsRecap(textarea)).toBe(false);
    expect(arrowStepsRecap(select)).toBe(false);
    expect(arrowStepsRecap(combo)).toBe(false);
  });
});
