import { describe, expect, it } from 'vitest';
import { arrowStepsRecap, gameRecap, keptLabel, recapStep, THEIR_CARDS_SHOWN, timelineWithoutNames } from './recapModel';
import { OPPONENT_NAME, PLAYER_NAME, recapDetail } from './reviewFixture';

const SHARE = {
  game_id: 'a1',
  player_deck_colors: 'BG',
  ended_turn: 3,
  outcome_reason: null,
  cards: { Forest: { image_url: 'https://cards.scryfall.io/forest.jpg', art_url: null, print: null } },
  art: { player: null, opponent: null },
  facts: {},
};

describe('gameRecap', () => {
  it('reads the kept hand, the life by turn, the timeline, their cards and the note', () => {
    const recap = gameRecap(recapDetail(), SHARE);
    expect(recap.hand).toEqual({ kept: ['Forest', 'Llanowar Elves', 'Swamp', 'Cut Down', 'Forest', 'Mosswood Dreadknight'], label: 'Kept 6 after one mulligan' });
    expect(recap.images).toEqual({ Forest: 'https://cards.scryfall.io/forest.jpg' });
    expect(recap.life).toEqual([
      { turn: 0, you: 20, opp: 20 },
      { turn: 1, you: 20, opp: 20 },
      { turn: 2, you: 17, opp: 20 },
      { turn: 3, you: 17, opp: 19 },
    ]);
    // The game page's own rows, every one of them.
    expect(recap.timeline.map((row) => row.id)).toEqual(recapDetail().timeline.map((row) => row.id));
    // Nonland, most played first; a land and an unknown card are left out.
    expect(recap.theirCards).toEqual([
      { name: 'Lightning Strike', plays: 2 },
      { name: 'Monastery Swiftspear', plays: 1 },
    ]);
    expect(recap.note).toBe('Should have held the removal.');
  });

  it('keeps the rest of the recap for a game with no log', () => {
    const recap = gameRecap({ ...recapDetail(), timeline: [] }, null);
    expect(recap.timeline).toEqual([]);
    expect(recap.life).toEqual([]);
    expect(recap.hand?.kept).toHaveLength(6);
    expect(recap.images).toEqual({});
  });

  it('takes both players’ names out of the timeline, never a card name', () => {
    const recap = gameRecap(recapDetail(), null);
    const text = recap.timeline.map((row) => `${row.text} ${row.text_segments.map((part) => part.text).join('')}`).join(' ');
    expect(text).not.toContain(OPPONENT_NAME);
    expect(text).not.toContain(PLAYER_NAME);
    expect(text).toContain(`Opponent's Lightning Strike`);
    expect(text).toContain('You conceded');
    const [row] = timelineWithoutNames(
      [{ ...recapDetail().timeline[0], text: `[${OPPONENT_NAME}'s Banner] for ${OPPONENT_NAME}`, text_segments: [] }],
      PLAYER_NAME,
      OPPONENT_NAME,
    );
    // Brackets hold card names: left as they are.
    expect(row.text).toBe(`[${OPPONENT_NAME}'s Banner] for Opponent`);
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

describe('the recap’s words', () => {
  it('says the mulligans in words', () => {
    expect(keptLabel(7, 0)).toBe('Kept 7');
    expect(keptLabel(6, 1)).toBe('Kept 6 after one mulligan');
    expect(keptLabel(5, 2)).toBe('Kept 5 after two mulligans');
    expect(keptLabel(7, null)).toBe('Kept 7');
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
