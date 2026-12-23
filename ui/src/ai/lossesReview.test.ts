import { describe, expect, it } from 'vitest';
import type { AiLossGame, AiReviewEstimate, MatchupRow } from '../api';
import {
  LOSS_COUNTS,
  cardTone,
  chartTop,
  chipEnding,
  chipOpponent,
  firstLitPattern,
  landBar,
  letterOf,
  lookAgainText,
  lossCards,
  lossOpponents,
  lossesCostText,
  lossesTitle,
  patternGames,
  savedScopeText,
} from './lossesReview';

function game(overrides: Partial<AiLossGame> = {}): AiLossGame {
  return {
    game_id: 'g1',
    started_at: '2026-11-23T20:00:00',
    format_label: 'Standard Best-of-1 (Ranked)',
    opponent_deck: 'Selesnya Counters',
    colors: 'WG',
    went_first: true,
    mulligans: 1,
    total_turns: 18,
    outcome_reason: 'You conceded',
    player_life: 6,
    opponent_life: 6,
    lands_seen: 5,
    total_cards_seen: 19,
    expected_lands_seen: 7.3,
    flags: [],
    note: '',
    tags: [],
    ...overrides,
  };
}

function estimate(overrides: Partial<AiReviewEstimate> = {}): AiReviewEstimate {
  return {
    input_tokens: 1810,
    input_chars: 6900,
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
    losses: { n: 10, losses_sent: 10, losses_total: 19, games: 46, wins: 27 },
    cost: {
      about_usd: 0.0012,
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

function matchupRow(opponent: string | null, losses: number, games = losses + 2): MatchupRow {
  return {
    deck_name: 'Test Deck',
    opponent_deck: opponent,
    games,
    wins: games - losses,
    losses,
    win_rate: null,
    g1_wins: 0,
    g1_losses: 0,
    later_wins: 0,
    later_losses: 0,
  };
}

describe('the losses review', () => {
  it('offers only 5, 10 and 20 losses', () => {
    expect([...LOSS_COUNTS]).toEqual([5, 10, 20]);
  });

  it('letters the losses as the tracker does', () => {
    expect([0, 1, 25, 26, 27].map(letterOf)).toEqual(['A', 'B', 'Z', 'AA', 'AB']);
  });

  it('puts each letter back on its game, in the order sent', () => {
    const cards = lossCards({ game_ids: ['g3', 'g1', 'gone'] }, { g1: game(), g3: game({ game_id: 'g3' }) });
    expect(cards.map((card) => [card.letter, card.gameId, card.game?.game_id ?? null])).toEqual([
      ['A', 'g3', 'g3'],
      ['B', 'g1', 'g1'],
      ['C', 'gone', null],
    ]);
    expect(lossCards(null, {})).toEqual([]);
  });

  it("reads each pattern's games, once each and upper case", () => {
    const reply = {
      patterns: [
        { title: 'a', games: ['b', 'C', 'B'], explanation: '', kind: null, advice: null },
        { title: 'b', games: [], explanation: '', kind: 'luck' as const, advice: null },
      ],
    };
    expect(patternGames(reply)).toEqual([['B', 'C'], []]);
    expect(firstLitPattern(reply)).toBe(0);
    expect(firstLitPattern({ patterns: [reply.patterns[1]] })).toBeNull();
  });

  it('marks the cards of the lit pattern and dims the rest', () => {
    expect(cardTone(['A', 'C'], 'A')).toBe('hot');
    expect(cardTone(['A', 'C'], 'B')).toBe('dim');
    expect(cardTone([], 'B')).toBe('');
    expect(cardTone(null, 'B')).toBe('');
  });

  it('words how a loss ended, short', () => {
    expect(chipEnding(game())).toBe('T18 · conceded · mull');
    expect(chipEnding(game({ outcome_reason: 'You reached 0 life', mulligans: 0, total_turns: 10 }))).toBe('T10 · died');
    expect(chipEnding(game({ mulligans: 2, total_turns: null, outcome_reason: 'unknown' }))).toBe('lost · mull ×2');
  });

  it('draws lands seen against expected on the larger of the two', () => {
    expect(landBar(game())).toEqual({ seen: 5, total: 19, expected: 7.3, seenPct: (5 / 7.3) * 100, expectedPct: 100 });
    expect(landBar(game({ lands_seen: null }))).toBeNull();
    expect(landBar(null)).toBeNull();
    expect(chartTop(lossCards({ game_ids: ['g1'] }, { g1: game({ lands_seen: 11 }) }))).toBe(12);
  });

  it('titles the section and says what a saved answer read', () => {
    expect(lossesTitle(null)).toBe('AI Coach on your losses');
    expect(lossesTitle('Dimir Doomsday')).toBe('AI Coach on your losses to Dimir Doomsday');
    expect(savedScopeText({ scope: { losses_sent: 10, losses_total: 19 } })).toBe(
      'The 10 newest of 19 losses, as short summaries.',
    );
    expect(savedScopeText({ scope: { losses_sent: 4, losses_total: 4 } })).toBe('Your 4 losses, as short summaries.');
  });

  it('says what a click sends and costs', () => {
    expect(lossesCostText(estimate())).toEqual({
      money: 'About 0.1¢.',
      detail: ' Sends short summaries of your 10 newest losses, about 1,810 tokens, to OpenAI (gpt-6-luna), billed to your key.',
    });
    const local = lossesCostText(estimate({ local: true, provider_label: 'LM Studio', model: 'qwen3-8b' }));
    expect(local.money).toBe('Local provider · no hosted fee tracked.');
    expect(lookAgainText(estimate())).toBe('about 0.1¢ (about 1,810 tokens to OpenAI, gpt-6-luna)');
  });

  it("lists the deck page's opponent decks by group, with 3 or more losses", () => {
    const rows = [
      matchupRow('Orzhov Lifegain', 2),
      matchupRow('Mono-White Lifegain', 2),
      matchupRow('Jeskai Control', 4),
      matchupRow('Izzet Prowess', 2),
      matchupRow(null, 9),
    ];
    const decks = [
      { opponent_deck: 'Orzhov Lifegain', colors: 'WB', source: 'list', group: 'Lifegain' },
      { opponent_deck: 'Mono-White Lifegain', colors: 'W', source: 'list', group: 'lifegain' },
      { opponent_deck: 'Jeskai Control', colors: 'WUR', source: 'role', group: 'Jeskai Control' },
      { opponent_deck: 'Izzet Prowess', colors: 'UR', source: 'list', group: 'Prowess' },
    ];
    expect(lossOpponents(rows, decks)).toEqual([
      { kind: 'group', value: 'Lifegain', losses: 4 },
      { kind: 'group', value: 'Jeskai Control', losses: 4 },
    ]);
    // A tracker without groups: exact names.
    expect(lossOpponents(rows, undefined)).toEqual([{ kind: 'name', value: 'Jeskai Control', losses: 4 }]);
  });
});

describe('chipOpponent', () => {
  it('names the opponent commander in a Brawl game, the deck name kept aside', () => {
    const brawl = game({ format_label: 'Brawl', opponent_deck: 'Abzan Counters', commanders: ['Light-Paws, Emperor\'s Voice'], opponent_commanders: ['Tymna the Weaver', 'Thrasios, Triton Hero'] });
    expect(chipOpponent(brawl)).toEqual({ text: 'Tymna the Weaver / Thrasios, Triton Hero', commander: true, deck: 'Abzan Counters' });
    // An unseen commander falls back to the deck name, as a game without commanders reads.
    expect(chipOpponent(game({ opponent_deck: null, commanders: ['Light-Paws, Emperor\'s Voice'], opponent_commanders: [] }))).toEqual({ text: 'Not named', commander: false, deck: null });
    expect(chipOpponent(game())).toEqual({ text: 'Selesnya Counters', commander: false, deck: null });
    expect(chipOpponent(null)).toEqual({ text: 'Game not found', commander: false, deck: null });
  });

  it('keeps the strip of cards in the review\'s order with each row', () => {
    const brawl = game({ game_id: 'b1', opponent_commanders: ['Atraxa, Praetors\' Voice'], commanders: [] });
    const cards = lossCards({ game_ids: ['b1', 'g1'] }, { b1: brawl, g1: game() });
    expect(cards.map((card) => [card.letter, chipOpponent(card.game).text])).toEqual([
      ['A', 'Atraxa, Praetors\' Voice'],
      ['B', 'Selesnya Counters'],
    ]);
  });
});
