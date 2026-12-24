import { describe, expect, it } from 'vitest';
import { buildMatchReportModel, type MatchGameInput } from './matchModel';
import { buildReportModel } from './model';
import { bo3Match, savedReview } from './testGames';

function inputs(match = bo3Match(), changes: { unreadable?: string; reviews?: Record<string, ReturnType<typeof savedReview>> } = {}): MatchGameInput[] {
  return match.games.map((game, index) => {
    const id = match.rows[index].game_id;
    const read = id !== changes.unreadable;
    return { row: match.rows[index], detail: read ? game.detail : null, share: read ? game.share : null, review: changes.reviews?.[id] ?? null };
  });
}

const hidden = { theme: 'light' as const, hideOpponentName: true };

describe('the whole-match report model', () => {
  it('prints one set of shared swaps with both explanations and the checked callout', () => {
    const review = savedReview({ kind: 'match' });
    const swaps = {
      summary: 'Protect the lead.', in_total: 1, out_total: 1, on_play_vs_draw: null, watch_for: [], confidence: null,
      in: [{ card: 'Negate', count: 1, why: 'Protect the board.' }],
      out: [{ card: 'Opt', count: 1, why: 'Trim a cantrip.' }],
    };
    review.reply!.plan = { ...swaps, summary: 'Use counters.', on_play: swaps, on_draw: { ...swaps, summary: 'Catch up.' } };
    review.reply!.moments = [{ ...review.reply!.moments[0], game: 2, assessment: 'good', highlight: true }];
    const model = buildMatchReportModel(inputs(), 'game-2', { ...hidden, matchReview: review });
    const text = model.matchReview?.text?.join(' ');
    expect(text?.match(/Negate/gu)).toHaveLength(1);
    expect(text).toContain('Protect the lead.');
    expect(text).toContain('Catch up.');
    expect(text).toContain('Best decision');
  });

  it('sums the match up and holds every game’s own report, in game order', () => {
    const review = savedReview({ game_id: 'game-2' });
    const m = buildMatchReportModel(inputs(bo3Match(), { reviews: { 'game-2': review } }), 'game-2', hidden);
    expect(m.title).toBe('Match report – Izzet Spells vs Opponent');
    expect(m.fileName).toBe('izzet-spells-vs-mono-green-stompy-2026-08-12-match.pdf');
    expect(m.formatText).toBe('Standard BO3 · Ranked');
    expect(m.lengthText).toBe('3 games · 33 min');
    expect(m.dateText).toContain('Aug 12, 2026');
    expect(m.result).toEqual({ result: 'win', score: '2–1', headline: 'Match won 2–1', note: null });
    expect(m.summary.map((game) => game.line)).toEqual([
      'Game 1 · Won · on the play · 6 turns',
      'Game 2 · Lost · on the draw · 6 turns',
      'Game 3 · Won · on the play · 6 turns',
    ]);
    expect(m.summary[1]).toMatchObject({ word: 'Lost', minutes: '11 min', sentence: 'You conceded on turn 6.', life: [6, 14], available: true });
    expect(m.summary[0].swaps).toEqual([]);
    expect(m.summary[1].swaps).toEqual(['+2x Negate', '+1x Duress', '−2x Opt', '−1x Spell Pierce']);
    expect(m.games.map((game) => [game.number, game.report.formatText])).toEqual([
      [1, 'Standard BO3 · Ranked · Game 1 of 3'],
      [2, 'Standard BO3 · Ranked · Game 2 of 3'],
      [3, 'Standard BO3 · Ranked · Game 3 of 3'],
    ]);
    // Only the game with a saved answer has one.
    expect(m.games.map((game) => Boolean(game.report.review))).toEqual([false, true, false]);
    expect(m.contents).toBe(
      'Each game follows in order: its result and decks, opening hand, life by turn and numbers, the AI Coach answer saved for game 2, then turn by turn.',
    );
    // Every game's images, once each.
    expect(m.images.cards).toEqual(['Opt', 'Island', 'Mountain', 'Lightning Strike', 'Spell Pierce', 'Steam Vents']);
    expect(m.images.art).toEqual(['Lightning Strike', 'Garruk, Primal Hunter']);
  });

  it('holds each game’s report exactly as the single game’s report would be', () => {
    const match = bo3Match();
    const review = savedReview({ game_id: 'game-3' });
    const m = buildMatchReportModel(inputs(match, { reviews: { 'game-3': review } }), 'game-1', { theme: 'dark', hideOpponentName: true });
    match.games.forEach((game, index) => {
      const alone = buildReportModel(game.detail, game.share, { theme: 'dark', hideOpponentName: true, review: index === 2 ? review : null });
      expect(m.games[index].report).toEqual(alone);
    });
  });

  it('lists a game that could not be read, with no pages, and says so', () => {
    const m = buildMatchReportModel(inputs(bo3Match(), { unreadable: 'game-3' }), 'game-2', hidden);
    expect(m.games.map((game) => game.number)).toEqual([1, 2]);
    expect(m.summary[2]).toMatchObject({ word: 'Won', available: false, sentence: null, life: null, swaps: [], line: 'Game 3 · Won · details not available' });
    // Its result still counts from the match's list.
    expect(m.result.headline).toBe('Match won 2–1');
    expect(m.lengthText).toBe('3 games · 33 min');
    expect(m.contents).toBe(
      'Each game follows in order: its result and decks, opening hand, life by turn and numbers, then turn by turn. Game 3 could not be read, so it has no pages here.',
    );
  });

  it('says the game score only for a match with no result, and a match that ended early', () => {
    const level = bo3Match(['win', 'loss']);
    expect(buildMatchReportModel(inputs(level), 'game-1', hidden).result.headline).toBe('Game score 1–1');
    level.games[0].share.match_result = 'loss';
    expect(buildMatchReportModel(inputs(level), 'game-1', hidden).result).toEqual({
      result: 'loss',
      score: '1–1',
      headline: 'Match lost',
      note: 'Game score 1–1: the match ended early.',
    });
    const swept = bo3Match(['loss', 'loss']);
    const m = buildMatchReportModel(inputs(swept), 'game-2', hidden);
    expect(m.result.headline).toBe('Match lost 0–2');
    expect(m.lengthText).toBe('2 games · 21 min');
  });

  it('counts no turns for a game whose log disagrees with them', () => {
    const match = bo3Match();
    match.games[0].detail.game.total_turns = 2;
    const m = buildMatchReportModel(inputs(match), 'game-1', hidden);
    expect(m.summary[0].line).toBe('Game 1 · Won · on the play');
    expect(m.summary[0].turns).toBeNull();
  });

  it('needs the game it was asked for', () => {
    expect(() => buildMatchReportModel(inputs(bo3Match(), { unreadable: 'game-2' }), 'game-2', hidden)).toThrow();
  });
});

describe('whole-match report colors', () => {
  it('carries the palette to the match and every game’s own report', () => {
    expect(buildMatchReportModel(inputs(), 'game-2', hidden).palette).toBe('standard');
    const m = buildMatchReportModel(inputs(), 'game-2', { ...hidden, palette: 'colorblind' });
    expect(m.palette).toBe('colorblind');
    expect(m.games.map((game) => game.report.palette)).toEqual(['colorblind', 'colorblind', 'colorblind']);
  });
});
