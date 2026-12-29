import { describe, expect, it } from 'vitest';
import type { LiveGameRow, LiveNow } from '../api';
import { DEMO_LIVE } from './demo';
import {
  clock,
  groupSeen,
  hypergeomPmf,
  landZones,
  matchLine,
  opponentDeck,
  opponentDeckName,
  percent,
  rankName,
  rankOrder,
  resultFacts,
  secondsSince,
  showsGame,
  span,
  streak,
  todayGames,
  todayRecord,
} from './liveView';

const now = DEMO_LIVE.now as LiveNow;

function game(overrides: Partial<LiveGameRow> = {}): LiveGameRow {
  return {
    id: 'g1',
    started_at: null,
    outcome: 'win',
    outcome_reason: null,
    total_turns: 9,
    duration_seconds: 600,
    game_number: 1,
    format: 'Standard (Ranked)',
    best_of: 1,
    deck_name: 'Stompy',
    went_first: 1,
    opponent_name: 'Villain',
    ...overrides,
  };
}

describe('live view helpers', () => {
  it('formats clocks, spans and rates', () => {
    expect(clock(42)).toBe('0:42');
    expect(clock(725)).toBe('12:05');
    expect(clock(3729)).toBe('1:02:09');
    expect(span(38 * 60)).toBe('38m');
    expect(span(2 * 3600 + 4 * 60)).toBe('2h 04m');
    expect(percent(61.8)).toBe('61.8%');
    expect(percent(75)).toBe('75%');
    expect(percent(null)).toBe('—');
    expect(secondsSince('2026-11-05T10:00:00Z', Date.parse('2026-11-05T10:01:30Z'))).toBe(90);
    expect(secondsSince(null, 0)).toBeNull();
  });

  it("picks today's games and record, from midnight", () => {
    const at = (id: string, started_at: string | null) => game({ id, started_at });
    const payload = {
      ...DEMO_LIVE,
      games: [at('S2:match:2:game:1', '2026-11-06T00:10:00'), at('S2:match:1:game:1', '2026-11-05T23:50:00')],
    };
    const midnight = new Date(2026, 10, 6, 0, 30).getTime();
    // The game from 23:50 belongs to yesterday, even in the same tracker session.
    expect(todayGames(payload, midnight).map((row) => row.id)).toEqual(['S2:match:2:game:1']);
    expect(todayRecord(payload)).toBe(DEMO_LIVE.today);
    expect(todayRecord(null)).toBeNull();
  });

  it('finds the current streak', () => {
    expect(streak(['win', 'win', 'loss', 'win'])).toEqual({ outcome: 'win', length: 2 });
    expect(streak(['loss'])).toEqual({ outcome: 'loss', length: 1 });
    expect(streak([])).toBeNull();
    expect(streak(undefined)).toBeNull();
  });

  it('shows game widgets in a game, and between games only with idle=show', () => {
    expect(showsGame(now, 'hide')).toBe(true);
    const between = { ...now, in_game: false, last_game_frozen: true };
    expect(showsGame(between, 'hide')).toBe(false);
    expect(showsGame(between, 'show')).toBe(true);
    expect(showsGame({ ...between, last_game_frozen: false }, 'show')).toBe(false);
    expect(showsGame(null, 'show')).toBe(false);
  });

  it('groups the opponent’s cards by type, lands apart', () => {
    const { groups, lands } = groupSeen(now.opponent_seen ?? []);
    expect(groups.map((group) => [group.label, group.cards.map((card) => card.name)])).toEqual([
      ['Creatures', ['Deep-Cavern Bat', 'Preacher of the Schism']],
      ['Planeswalkers', ['Kaito, Bane of Nightmares']],
      ['Instants & sorceries', ['Cut Down', 'Go for the Throat']],
    ]);
    // Most played first.
    expect(lands.map((card) => card.name)).toEqual(['Island', 'Swamp', 'Watery Grave']);
    // A land with a mana cost (a modal double-faced card's front) stays with the spells.
    const mdfc = groupSeen([{ name: 'Fell the Profane // Fell Mire', type: 'Land', mana_cost: '{2}{B}{B}', mana_value: 4, count: 1 }]);
    expect(mdfc.lands).toEqual([]);
    expect(mdfc.groups[0].label).toBe('Other');
  });

  it('matches draw_quality’s 10 % flood and screw tails', () => {
    // Reference bounds from draw_quality.hypergeom_tail_at_most / _at_least.
    expect(landZones(60, 24, 15)).toEqual({ screwMax: 3, floodMin: 9 });
    expect(landZones(60, 22, 12)).toEqual({ screwMax: 2, floodMin: 7 });
    expect(landZones(99, 36, 20)).toEqual({ screwMax: 4, floodMin: 11 });
    expect(landZones(40, 17, 7)).toEqual({ screwMax: 0, floodMin: 6 });
    const total = Array.from({ length: 8 }, (_, k) => hypergeomPmf(k, 60, 24, 7)).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 10);
  });

  it('picks result highlights', () => {
    const frozen = { ...now, in_game: false, game_id: 'g1', player_life: 20, opponent_life: 0, draw_quality: null };
    expect(resultFacts(game({ went_first: 0, total_turns: 5 }), frozen)).toEqual([
      'Untouched: finished on 20 life',
      'Won on the draw',
    ]);
    const flooded = { ...now, player_life: 3, opponent_life: 2, draw_quality: { ...now.draw_quality!, is_flood: true, lands_seen: 10, total_cards_seen: 15 } };
    expect(resultFacts(game({ outcome: 'loss' }), flooded)).toEqual(['Flooded: 10 lands in 15 cards', 'So close: they were on 2 life']);
    expect(resultFacts(game({ total_turns: 6 }), null)).toEqual(['Turn-6 win']);
    expect(resultFacts(game({ outcome: 'loss' }), null)).toEqual([]);
  });

  it('describes the match in Bo3 only', () => {
    expect(matchLine(game(), now)).toBeNull();
    const bo3 = game({ best_of: 3, game_number: 2 });
    expect(matchLine(bo3, { ...now, match_score: { wins: 1, losses: 1, draws: 0 } })).toBe('Game 2 · Match 1–1');
    expect(matchLine(bo3, { ...now, match_score: { wins: 2, losses: 1, draws: 0 } })).toBe('Match won 2–1');
    expect(matchLine(bo3, { ...now, match_score: { wins: 0, losses: 2, draws: 0 } })).toBe('Match lost 0–2');
  });

  it('orders ranks for the climb', () => {
    const rank = (rank_class: string, rank_level: number, rank_step = 0) => ({
      rank_class,
      rank_level,
      rank_step,
      rank_steps: 6,
      mythic_percentile: null,
      mythic_rank: null,
    });
    expect(rankOrder(rank('Gold', 1)) > rankOrder(rank('Gold', 2))).toBe(true);
    expect(rankOrder(rank('Platinum', 4)) > rankOrder(rank('Gold', 1, 5))).toBe(true);
    expect(rankOrder(rank('Gold', 2, 3)) > rankOrder(rank('Gold', 2, 1))).toBe(true);
    expect(rankOrder({ ...rank('Mythic', 0), mythic_rank: 500 }) > rankOrder(rank('Diamond', 1, 5))).toBe(true);
    expect(rankName(rank('Diamond', 2))).toBe('Diamond 2');
    expect(rankName({ ...rank('Mythic', 0), mythic_percentile: 92 })).toBe('Mythic 92%');
  });
});

describe('opponentDeckName', () => {
  const guess = { archetype: 'Dimir Midrange', matched_cards: 4, wins: 7, losses: 5 };
  const live = (overrides: Partial<LiveNow>): LiveNow =>
    ({ ...now, opponent_commanders: [], opponent_colors: 'UB', archetype_guess: null, deck_match: null, ...overrides }) as LiveNow;

  it('puts a list or rule name before the history guess', () => {
    const list = live({ archetype_guess: guess, deck_match: { name: 'Dimir Excavator', source: 'list' } });
    expect(opponentDeckName(list)).toEqual({ name: 'Dimir Excavator', source: 'list', note: 'Matches current meta decks' });
    expect(opponentDeck(list)).toBe('Dimir Excavator');
    const rule = live({ archetype_guess: guess, deck_match: { name: 'Dimir Reanimator', source: 'rule' } });
    expect(opponentDeckName(rule)).toEqual({ name: 'Dimir Reanimator', source: 'rule', note: 'From its signature cards' });
  });

  it('shows the saved match deck before a card is played and follows fresh evidence', () => {
    const start = live({ game_number: 2, opponent_deck: 'Dimir Reanimator', opponent_seen: [] });
    expect(opponentDeckName(start)).toEqual({ name: 'Dimir Reanimator', source: 'match', note: 'From this match' });
    expect(opponentDeck(start)).toBe('Dimir Reanimator');
    expect(opponentDeck(live({ game_number: 2, archetype_guess: guess }))).toBe('Dimir Midrange');
  });

  it('puts the history guess before a role or makeup name, then the colours', () => {
    const role = { name: 'Dimir Control', source: 'role' } as const;
    expect(opponentDeckName(live({ archetype_guess: guess, deck_match: role }))).toEqual({
      name: 'Dimir Midrange',
      source: 'history',
      note: 'Likely · 4 cards match',
    });
    expect(opponentDeckName(live({ deck_match: role }))).toEqual({ name: 'Dimir Control', source: 'role', note: 'By its colors and cards' });
    expect(opponentDeckName(live({ deck_match: { name: 'Dimir Aggro', source: 'makeup' } })).note).toBe('By its colors and cards');
    expect(opponentDeckName(live({}))).toEqual({ name: 'Dimir', source: 'colors', note: null });
    expect(opponentDeckName(live({ opponent_colors: '' }))).toEqual({ name: null, source: 'none', note: null });
  });

  it('keeps the commander in Brawl, with the deck type beside it', () => {
    const brawl = live({ opponent_commanders: ['Zada, Hedron Grinder'], archetype_guess: guess });
    expect(opponentDeckName(brawl)).toEqual({ name: 'Zada, Hedron Grinder', source: 'commander', note: null });
    expect(opponentDeckName({ ...brawl, deck_match: { name: 'Boros Aggro', source: 'role' } })).toEqual({
      name: 'Zada, Hedron Grinder',
      source: 'commander',
      note: 'Commander · Boros Aggro',
    });
  });

  it('reads a tracker that sends no deck_match as before', () => {
    const old = { ...live({ archetype_guess: guess }) };
    delete old.deck_match;
    expect(opponentDeck(old)).toBe('Dimir Midrange');
  });
});
