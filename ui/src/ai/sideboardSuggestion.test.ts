import { describe, expect, it } from 'vitest';
import type { AiReviewEstimate, AiSideboardReply } from '../api';
import { combinedPlan } from './combinedPlan';
import { planNote } from './planNote';
import type { SideboardDecklist, SideboardPlan } from '../sideboardApi';
import {
  MAX_NOTE_LENGTH,
  cardsAfter,
  confidenceOf,
  draftFromSuggestion,
  planFromSuggestion,
  planMatches,
  sideboardCostText,
  sideboardPreviewText,
  splitSummary,
  suggestedNote,
  suggestionDiff,
} from './sideboardSuggestion';

const DECKLIST: SideboardDecklist = {
  main: [
    { name: 'Salt Vampire', quantity: 4, type: 'Creature', arena_id: 11, mana_cost: '{1}{B}', mana_value: 2 },
    { name: 'Forest', quantity: 20, type: 'Land', arena_id: 12, mana_cost: null, mana_value: 0 },
  ],
  sideboard: [
    { name: 'Duress', quantity: 3, type: 'Sorcery', arena_id: 21, mana_cost: '{B}', mana_value: 1 },
    { name: 'Torpor Orb', quantity: 2, type: 'Artifact', arena_id: 22, mana_cost: '{2}', mana_value: 2 },
  ],
  main_count: 60,
  digest: 'abc123',
};

function reply(overrides: Partial<AiSideboardReply> = {}): AiSideboardReply {
  return {
    summary: 'A creature deck with first strike. Trade card draw for removal.',
    in: [
      { card: 'Duress', count: 2, why: 'Takes their tricks.' },
      { card: 'Torpor Orb', count: 1, why: null },
    ],
    out: [{ card: 'Salt Vampire', count: 3, why: 'Trades badly.' }],
    in_total: 3,
    out_total: 3,
    on_play_vs_draw: 'Same plan on the draw.',
    watch_for: [
      { card: 'Not on My Watch', why: 'Attack with the lesser creature.' },
      { card: null, why: 'Keep two mana up.' },
    ],
    confidence: 'high',
    dropped: [],
    ...overrides,
  };
}

describe('planFromSuggestion', () => {
  it('keeps every line and its count, with the list’s Arena ids', () => {
    const body = planFromSuggestion(reply(), DECKLIST, {
      deck: 'Golgari Midrange',
      deckId: 'arena-1',
      opponent: 'Lifegain',
      createdAt: '2026-12-01T21:52:00',
    });
    expect(body.deck).toBe('Golgari Midrange');
    expect(body.deck_id).toBe('arena-1');
    expect(body.opponent).toBe('Lifegain');
    expect(body.kind).toBe('group');
    expect(body.side).toBe('any');
    expect(body.base_main_count).toBe(60);
    expect(body.decklist_digest).toBe('abc123');
    expect(body.cards_in).toEqual([
      { name: 'Duress', quantity: 2, arena_id: 21 },
      { name: 'Torpor Orb', quantity: 1, arena_id: 22 },
    ]);
    expect(body.cards_out).toEqual([{ name: 'Salt Vampire', quantity: 3, arena_id: 11 }]);
  });

  it('drops nothing that passed the server’s checks, even a card the page’s list lacks', () => {
    const lines = reply({ in: [{ card: 'Duress', count: 2, why: null }, { card: 'Cut Down', count: 1, why: null }] });
    const body = planFromSuggestion(lines, DECKLIST, {
      deck: 'D',
      deckId: null,
      opponent: 'G',
      createdAt: '2026-12-01T21:52:00',
    });
    expect(body.cards_in.map((line) => [line.name, line.quantity, line.arena_id])).toEqual([
      ['Duress', 2, 21],
      ['Cut Down', 1, null],
    ]);
  });

  it('starts the note with "Suggested by AI, <date>" and keeps the player’s own earlier note', () => {
    const note = suggestedNote(reply(), '2026-12-01T21:52:00', 'Discard first.');
    expect(note).toMatch(/^Suggested by AI, \S+\. A creature deck with first strike\./u);
    expect(note).toContain('Same plan on the draw.');
    expect(note).toContain('Watch for: Not on My Watch; Keep two mana up.');
    expect(note.endsWith('Your earlier note: Discard first.')).toBe(true);
    // An earlier suggestion's note is replaced, not stacked.
    expect(suggestedNote(reply(), '2026-12-01T21:52:00', 'Suggested by AI, 11/30/26. Old.')).not.toContain('Old.');
  });

  it('caps the note at the plan’s limit', () => {
    const long = reply({ summary: 'word '.repeat(600).trim() });
    const note = suggestedNote(long, '2026-12-01T21:52:00', 'x '.repeat(400));
    expect(note.length).toBeLessThanOrEqual(MAX_NOTE_LENGTH);
    expect(note.endsWith('…')).toBe(true);
    expect(note.startsWith('Suggested by AI, ')).toBe(true);
  });

  it('gives "Edit first" the same lines as a draft', () => {
    const draft = draftFromSuggestion(reply(), DECKLIST, '2026-12-01T21:52:00');
    expect(draft.in.map((line) => line.quantity)).toEqual([2, 1]);
    expect(draft.out).toEqual([{ name: 'Salt Vampire', quantity: 3, arena_id: 11 }]);
    expect(draft.note.startsWith('Suggested by AI')).toBe(true);
  });
});

describe('the card’s lines', () => {
  it('counts the deck after the swaps and never evens an unbalanced plan', () => {
    expect(cardsAfter(60, reply())).toEqual({ total: 60, balanced: true });
    expect(cardsAfter(60, reply({ in_total: 3, out_total: 2 }))).toEqual({ total: 61, balanced: false });
  });

  it('compares with the last boarded game', () => {
    const last = {
      number: 2,
      date: '2026-11-30T20:00:00',
      in: [
        { name: 'Duress', quantity: 2 },
        { name: 'Strategic Betrayal', quantity: 1 },
      ],
      out: [{ name: 'Salt Vampire', quantity: 2 }],
    };
    const text = suggestionDiff(reply(), last);
    expect(text).toMatch(/^Compared with your game 2 on .+: both bring in 2 Duress and take out 2 Salt Vampire\./u);
    expect(text).toContain('You also brought in 1 Strategic Betrayal; this plan does not.');
    expect(text).toContain('This plan also brings in 1 Torpor Orb and takes out 1 Salt Vampire.');
    expect(suggestionDiff(reply(), null)).toBeNull();
    const same = { number: 3, date: null, in: [{ name: 'Duress', quantity: 2 }, { name: 'Torpor Orb', quantity: 1 }], out: [{ name: 'Salt Vampire', quantity: 3 }] };
    expect(suggestionDiff(reply(), same)).toBe('Compared with your game 3: the same swaps.');
  });

  it('reads confidence from the evidence, never from the model', () => {
    // The model said "high"; one match and two games are low whatever it says.
    expect(confidenceOf({ bo3_matches: 1, games: 2, cards_seen: 22 })).toEqual({
      level: 'low',
      text: '1 match with this deck, 2 games against them, 22 cards of theirs seen',
    });
    expect(confidenceOf({ bo3_matches: 3, games: 6, cards_seen: 30 }).level).toBe('medium');
    expect(confidenceOf({ bo3_matches: 0, games: 40, cards_seen: 90 }).level).toBe('medium');
    expect(confidenceOf({ bo3_matches: 9, games: 20, cards_seen: 60 }).level).toBe('high');
    expect(confidenceOf(null).level).toBe('low');
  });

  it('splits the summary for its bold lead', () => {
    expect(splitSummary('One. Two and three.')).toEqual(['One.', 'Two and three.']);
    expect(splitSummary('Only one')).toEqual(['Only one', '']);
  });

  it('knows when the saved plan is the suggestion', () => {
    const plan = {
      cards_in: [
        { name: 'Torpor Orb', quantity: 1 },
        { name: 'Duress', quantity: 2 },
      ],
      cards_out: [{ name: 'Salt Vampire', quantity: 3 }],
    };
    expect(planMatches(plan, reply())).toBe(true);
    expect(planMatches({ ...plan, cards_out: [{ name: 'Salt Vampire', quantity: 2 }] }, reply())).toBe(false);
    expect(planMatches(null, reply())).toBe(false);
  });
});

function estimate(overrides: Partial<AiReviewEstimate> = {}): AiReviewEstimate {
  return {
    input_tokens: 2500,
    input_chars: 9500,
    cut_level: 0,
    cut_text: null,
    fits: true,
    budget_tokens: 16000,
    max_tokens: 16000,
    folded_turns: [],
    provider: 'openai',
    provider_label: 'OpenAI',
    model: 'gpt-6-luna',
    local: false,
    provider_ready: true,
    provider_missing: null,
    context_tokens: 4096,
    evidence: { bo3_matches: 1, post_games: 1, games: 2, cards_seen: 22 },
    cost: {
      about_usd: 0.001,
      at_most_usd: null,
      priced: true,
      local: false,
      free_tier: false,
      pricing_url: null,
      source: 'models.dev',
    },
    ...overrides,
  };
}

describe('sideboardCostText', () => {
  it('says what a click sends and costs', () => {
    expect(sideboardCostText(estimate({ cost: { ...estimate().cost, at_most_usd: 0.009 } }))).toEqual({
      money: 'About 0.1¢, at most 0.9¢',
      billing: 'Billed to your key',
      model: 'OpenAI · gpt-6-luna · ≈2,500 tokens',
    });
    expect(sideboardPreviewText(estimate(), false)).toContain('22 opponent cards');
    expect(sideboardPreviewText(estimate(), false)).not.toContain('saved plan note');
    const reduced = estimate({ evidence: { ...estimate().evidence!, cards_sent: 10 } });
    expect(sideboardPreviewText(reduced, true)).toContain('10 of 22 opponent cards, swaps, and saved plan note');
  });

  it('is free on a local model and says when no price is known', () => {
    const local = sideboardCostText(estimate({ local: true, model: 'qwen3-8b' }));
    expect(local.money).toBe('Local provider · no hosted fee tracked');
    expect(local.notice).toContain('May take a few minutes.');
    const unpriced = sideboardCostText(estimate({ cost: { ...estimate().cost, priced: false, about_usd: null } }));
    expect(unpriced.money).toContain('No price found');
    expect(unpriced.model).toContain('≈2,500 tokens');
    expect(unpriced.notice).toContain('spending limit');
  });
});


describe('shared play and draw swaps', () => {
  const play = reply({ summary: 'Take the initiative.' });
  const draw = reply({
    summary: 'Hold up interaction.',
    in: [play.in[1], { ...play.in[0], why: 'Check for a fast start.' }],
  });

  it('matches by name and count, retaining distinct reasons in one list and one saved note', () => {
    const base = reply({ on_play: play, on_draw: draw });
    const merged = combinedPlan(base)!;
    expect(merged.includesBase).toBe(true);
    expect(merged.shared.in[0].why).toContain('Takes their tricks.');
    expect(merged.shared.in[0].why).toContain('Draw — Check for a fast start.');
    expect(merged.shared.out[0].why).toBe('Trades badly.');
    const draft = draftFromSuggestion(base, DECKLIST, '2026-12-01');
    expect(draft.note.match(/2 Duress/gu)).toHaveLength(1);
    expect(draft.note).toContain('Play — Take the initiative.');
    expect(draft.note).toContain('Draw — Hold up interaction.');
    const parsed = planNote({ note: draft.note, cards_in: draft.in, cards_out: draft.out } as SideboardPlan);
    expect(parsed?.variants).toMatchObject([{ orders: ['Play', 'Draw'], matches: true }]);
    expect(play.in[0].why).toBe('Takes their tricks.');
  });

  it('keeps differing, partial or invalid lists separate', () => {
    for (const other of [
      undefined, { ...draw, dropped: ['bad card'] }, { ...draw, out_total: 2 },
      { ...draw, in: [{ ...draw.in[0], count: 2 }, { ...draw.in[1], count: 1 }] },
      { ...draw, out: [{ ...draw.out[0], card: 'Forest' }] },
    ]) {
      expect(combinedPlan(reply({ on_play: play, on_draw: other }))).toBeNull();
    }
  });
});
