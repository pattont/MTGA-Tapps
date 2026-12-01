import { describe, expect, it } from 'vitest';
import type { SideboardDecklist, SideboardEvidence, SideboardPlan } from './sideboardApi';
import {
  addLine,
  countLine,
  countText,
  defaultDeck,
  evidenceHint,
  inferredNote,
  lastMatchDraft,
  lastMatchSentence,
  ledgerSubtitle,
  listChanged,
  madeText,
  mainDeckChips,
  maxCopies,
  misfits,
  pickerDecks,
  planFor,
  removeLine,
  stepLine,
} from './sideboardGuide';

const LIST: SideboardDecklist = {
  main: [
    { name: 'Forest', quantity: 20, type: 'Land', arena_id: 1, mana_cost: null, mana_value: 0 },
    { name: 'Cut Down', quantity: 2, type: 'Instant', arena_id: 2, mana_cost: '{B}', mana_value: 1 },
    { name: 'Llanowar Elves', quantity: 4, type: 'Creature', arena_id: 3, mana_cost: '{G}', mana_value: 1 },
    { name: 'Requiting Hex', quantity: 2, type: 'Instant', arena_id: 4, mana_cost: '{B}', mana_value: 1 },
  ],
  sideboard: [{ name: 'Duress', quantity: 3, type: 'Sorcery', arena_id: 5, mana_cost: '{B}', mana_value: 1 }],
  main_count: 60,
  digest: 'new',
};

function plan(overrides: Partial<SideboardPlan> = {}): SideboardPlan {
  return {
    own_deck: 'Golgari Midrange',
    own_deck_id: 'arena-1',
    opponent: 'Lifegain',
    opponent_kind: 'group',
    side: 'any',
    note: null,
    base_main_count: 60,
    decklist_digest: 'old',
    created_at: '2026-06-01T00:00:00+00:00',
    updated_at: '2026-06-01T00:00:00+00:00',
    cards_in: [{ name: 'Duress', quantity: 2 }],
    cards_out: [{ name: 'Requiting Hex', quantity: 2 }],
    ...overrides,
  };
}

function evidence(overrides: Partial<SideboardEvidence> = {}): SideboardEvidence {
  return {
    opponent_deck: 'Azorius Lifegain',
    group: null,
    names: ['Azorius Lifegain'],
    plan_group: 'Lifegain',
    deck: 'Golgari Midrange',
    deck_id: 'arena-1',
    decks: [],
    decklist: LIST,
    record: {
      game1: { play: { wins: 0, losses: 0 }, draw: { wins: 0, losses: 0 }, all: { wins: 0, losses: 0 } },
      post: { play: { wins: 0, losses: 0 }, draw: { wins: 0, losses: 0 }, all: { wins: 0, losses: 0 } },
      game2: { wins: 0, losses: 0 },
      game3: { wins: 0, losses: 0 },
      matches: { wins: 0, losses: 0 },
    },
    matches: [],
    swaps: [],
    bo3_matches: 0,
    post_games: 0,
    left_out: 0,
    ...overrides,
  };
}

describe('the count line', () => {
  it('adds and removes from the base, and warns only below it', () => {
    const even = countLine(60, [{ name: 'A', quantity: 2 }], [{ name: 'B', quantity: 2 }]);
    expect(countText(even)).toBe('60 +2 −2 = 60 cards');
    expect(even.short).toBe(false);
    expect(countLine(60, [{ name: 'A', quantity: 3 }], [{ name: 'B', quantity: 1 }]).short).toBe(false);
    expect(countLine(60, [], [{ name: 'B', quantity: 1 }])).toMatchObject({ total: 59, short: true });
    expect(countLine(0, [], [{ name: 'B', quantity: 1 }]).short).toBe(false);
  });
});

describe('lines that no longer fit the list', () => {
  it('marks In cards not in the sideboard and Out cards not in the deck', () => {
    const marks = misfits(
      [
        { name: 'Duress', quantity: 4 },
        { name: 'Thoughtseize', quantity: 1 },
      ],
      [
        { name: 'Cut Down', quantity: 2 },
        { name: 'Sheoldred', quantity: 1 },
      ],
      LIST,
    );
    expect([...marks.keys()]).toEqual(['in|Duress', 'in|Thoughtseize', 'out|Sheoldred']);
    expect(marks.get('out|Sheoldred')).toBe('Not in your deck now');
    expect(misfits([{ name: 'X', quantity: 1 }], [], { ...LIST, main: [] }).size).toBe(0);
  });

  it('sees a changed list by its digest', () => {
    expect(listChanged(plan(), LIST)).toBe(true);
    expect(listChanged(plan({ decklist_digest: 'new' }), LIST)).toBe(false);
    expect(listChanged(plan({ decklist_digest: null }), LIST)).toBe(false);
  });
});

describe('made N of M', () => {
  const swaps = [{ name: 'Duress', direction: 'in' as const, type: null, copies: 2, games: 2, wins: 1, losses: 1 }];
  it('reads the evidence and says never otherwise', () => {
    expect(madeText(swaps, 'in', 'duress', 3)).toBe('made 2 of 3');
    expect(madeText(swaps, 'out', 'Duress', 3)).toBe('never');
    expect(madeText(swaps, 'in', 'Duress', 0)).toBeNull();
  });
});

describe('the last match', () => {
  const ev = evidence({
    matches: [
      {
        match_id: 'new',
        date: '2026-06-02',
        result: 'loss',
        games: [
          { number: 1, outcome: 'win', on_play: true, in: [], out: [] },
          { number: 3, outcome: 'loss', on_play: true, in: [{ name: 'Duress', quantity: 1 }], out: [] },
          {
            number: 2,
            outcome: 'loss',
            on_play: false,
            in: [{ name: 'Duress', quantity: 2 }],
            out: [{ name: 'Cut Down', quantity: 2 }],
          },
        ],
      },
    ],
  });

  it('starts a draft from its game 2 and names it', () => {
    expect(lastMatchDraft(ev)).toEqual({
      in: [{ name: 'Duress', quantity: 2 }],
      out: [{ name: 'Cut Down', quantity: 2 }],
      note: '',
    });
    expect(lastMatchSentence(ev)).toBe('Last match you brought in 2 Duress and took out 2 Cut Down.');
    expect(lastMatchDraft(evidence())).toBeNull();
    expect(lastMatchSentence(evidence())).toBeNull();
  });
});

describe('the deck picker', () => {
  const decks = [
    { deck_name: 'Mono-Red', games: 9, bo3_games: 0, last_played: null },
    { deck_name: 'Golgari Midrange', games: 4, bo3_games: 4, last_played: null },
    { deck_name: '(unknown)', games: 20, bo3_games: 20, last_played: null },
  ];

  it('lists your decks, then decks with a plan but no games', () => {
    expect(pickerDecks(decks, [plan({ own_deck: 'Old Deck' })])).toEqual(['Mono-Red', 'Golgari Midrange', 'Old Deck']);
  });

  it('defaults to the last saved plan, then the most Bo3 games', () => {
    expect(
      defaultDeck(decks, [
        plan({ own_deck: 'A', updated_at: '2026-06-01' }),
        plan({ own_deck: 'B', updated_at: '2026-06-03' }),
      ]),
    ).toBe('B');
    expect(defaultDeck(decks, [])).toBe('Golgari Midrange');
    expect(defaultDeck(decks.slice(0, 1), [])).toBe('Mono-Red');
    expect(defaultDeck([], [])).toBeNull();
  });

  it('matches the deck name exactly as the games carry it', () => {
    const spaced = plan({ own_deck: 'Golgari  Midrange ', own_deck_id: null });
    expect(planFor([spaced], 'Golgari  Midrange ', null)).toBe(spaced);
    expect(planFor([spaced], 'Golgari Midrange', null)).toBeNull();
  });

  it('finds a renamed deck by its Arena id', () => {
    expect(planFor([plan()], 'Golgari Rot', 'arena-1')?.own_deck).toBe('Golgari Midrange');
    expect(planFor([plan()], 'Golgari Rot', null)).toBeNull();
  });
});

describe('the editor draft', () => {
  it('adds once, moves a card across sides, steps within bounds and removes', () => {
    let draft = { in: [], out: [], note: '' } as Parameters<typeof addLine>[0];
    draft = addLine(draft, 'in', 'Duress');
    expect(addLine(draft, 'in', 'Duress', 3)).toBe(draft);
    draft = stepLine(draft, 'in', 'Duress', 1, 3);
    draft = stepLine(draft, 'in', 'Duress', 5, 3);
    expect(draft.in).toEqual([{ name: 'Duress', quantity: 3, arena_id: null }]);
    draft = stepLine(draft, 'in', 'Duress', -9, 3);
    expect(draft.in[0].quantity).toBe(1);
    draft = addLine(draft, 'out', 'Duress');
    expect(draft.in).toEqual([]);
    expect(removeLine(draft, 'out', 'Duress').out).toEqual([]);
  });

  it('caps a line at the copies in the list', () => {
    expect(maxCopies(LIST, 'in', { name: 'Duress', quantity: 1 })).toBe(3);
    expect(maxCopies(LIST, 'out', { name: 'Cut Down', quantity: 1 })).toBe(2);
    expect(maxCopies(null, 'in', { name: 'Duress', quantity: 1 })).toBe(4);
  });

  it('lists the main deck spells by mana value, lands last', () => {
    expect(mainDeckChips(LIST).map((line) => line.name)).toEqual(['Cut Down', 'Llanowar Elves', 'Requiting Hex', 'Forest']);
  });
});

describe('texts', () => {
  it('counts matches and games', () => {
    expect(evidenceHint({ bo3_matches: 1, post_games: 2 })).toBe('1 match in Best-of-3 · 2 games after sideboarding');
    expect(ledgerSubtitle(1)).toBe('1 game after sideboarding so far');
    expect(ledgerSubtitle(2)).toBe('Only 2 games after sideboarding so far');
    expect(ledgerSubtitle(8)).toBe('8 games after sideboarding, against game 1 of the same match');
  });
});

describe('the settled-match note', () => {
  it('says nothing without settled matches and counts them otherwise', () => {
    expect(inferredNote(0)).toBe('');
    expect(inferredNote(1)).toBe(' 1 match is counted from where it stopped: a player left one game ahead.');
    expect(inferredNote(3)).toContain('3 matches are counted');
    expect(inferredNote(2)).not.toMatch(/\u2014/);
  });
});
