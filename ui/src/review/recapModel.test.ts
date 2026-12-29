import { describe, expect, it } from 'vitest';
import { arrowStepsRecap, gameRecap, keptLabel, recapStep, theirCardsOf, timelineWithoutNames } from './recapModel';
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
    expect(recap.hand).toEqual({ kept: recapDetail().opening_hand, label: 'Kept 6 after one mulligan' });
    expect(recap.images).toEqual({ Forest: 'https://cards.scryfall.io/forest.jpg' });
    expect(recap.life).toEqual([
      { turn_number: 0, player_life: 20, opponent_life: 20 },
      { turn_number: 1, player_life: 20, opponent_life: 20 },
      { turn_number: 2, player_life: 17, opponent_life: 20 },
      { turn_number: 3, player_life: 17, opponent_life: 19 },
    ]);
    // The game page's own rows, every one of them.
    expect(recap.timeline.map((row) => row.id)).toEqual(recapDetail().timeline.map((row) => row.id));
    // Cast cards (nonland, an unknown card left out), lands apart, nothing revealed.
    expect(recap.theirCards).toEqual({
      played: [
        { name: 'Lightning Strike', turn: null, caption: 'Cast ×2' },
        { name: 'Monastery Swiftspear', turn: null, caption: 'Cast' },
      ],
      lands: [{ name: 'Mountain', count: 3 }],
      revealed: [],
    });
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

  it('lists every card they cast by its first turn, and what was revealed without being cast', () => {
    const card = (display_name: string, extra: Record<string, unknown>) => ({
      display_name,
      type_category: 'Instant',
      played_count: 0,
      drawn_count: 0,
      discarded_count: 0,
      milled_count: 0,
      exiled_count: 0,
      ...extra,
    });
    const many = Array.from({ length: 14 }, (_, index) => card(`Spell ${String(index).padStart(2, '0')}`, { played_count: 1, turns_played: [14 - index] }));
    const theirs = theirCardsOf([
      ...many,
      card('Shock', { played_count: 2, turns_played: [5, 3], discarded_count: 1, first_seen_turn: 3 }),
      card('Plains', { type_category: 'Land', played_count: 2, turns_played: [2, 4] }),
      card('Sacred Foundry', { type_category: 'Land', played_count: 1, turns_played: [1] }),
      card('Opt', { milled_count: 1, first_seen_turn: 6 }),
      card('Duress', { milled_count: 2, first_seen_turn: 6 }),
      card('Card #91234', { milled_count: 1, first_seen_turn: 6 }),
    ]);
    expect(theirs.played).toHaveLength(15);
    expect(theirs.played.slice(0, 3)).toEqual([
      { name: 'Spell 13', turn: 1, caption: 'Turn 1' },
      { name: 'Spell 12', turn: 2, caption: 'Turn 2' },
      { name: 'Shock', turn: 3, caption: 'Turn 3 · ×2' },
    ]);
    expect(theirs.lands).toEqual([
      { name: 'Sacred Foundry', count: 1 },
      { name: 'Plains', count: 2 },
    ]);
    // Cast and later discarded: in both lists. The reveal turn is named only when it is certain.
    expect(theirs.revealed).toEqual([
      { name: 'Shock', turn: 3, caption: 'Discarded' },
      { name: 'Duress', turn: 6, caption: 'Milled ×2' },
      { name: 'Opt', turn: 6, caption: 'Milled on turn 6' },
    ]);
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
