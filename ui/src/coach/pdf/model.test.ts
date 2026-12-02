import { describe, expect, it } from 'vitest';
import { coachReportModel, LATEST_LOSSES, periodText, type CoachReportOptions } from './model';
import { coachData, coachLoss } from './testData';

const options = (extra: Partial<CoachReportOptions> = {}): CoachReportOptions => ({
  theme: 'light',
  hideNames: true,
  include: { summary: true, losses: 'all', turnTables: false },
  fileBase: 'gearwright-artifacts-x-coach-2026-11-23',
  madeAt: new Date(2026, 11, 1, 9, 30),
  ...extra,
});

describe('coach report model', () => {
  it('fills the six tiles from the payload', () => {
    const model = coachReportModel(coachData(), options());
    expect(model.summary?.tiles.map((tile) => [tile.label, tile.value, tile.extra])).toEqual([
      ['Record', '27–19', '58.7% · 46 games'],
      ['Ranked', '25–18', '58.1%'],
      ['On the play', '9–9', '50%'],
      ['On the draw', '18–10', '64.3%'],
      ['Mana', '2 · 1', 'Flood · screw games'],
      ['Game length', '13.2', 'turns on average'],
    ]);
  });

  it('shows the casual record when no game was ranked', () => {
    const model = coachReportModel(coachData({ ranked: { wins: 0, losses: 0, win_rate: null } }), options());
    expect(model.summary?.tiles[1]).toMatchObject({ label: 'Casual', value: '2–1' });
  });

  it('heads the report with the deck, the period and who made it', () => {
    const model = coachReportModel(coachData(), options());
    expect(model.deckTitle).toBe('Gearwright Artifacts (X)');
    expect(model.subLine).toBe('Standard Best-of-1 · 26 Oct – 23 Nov 2026 · 46 games');
    expect(model.madeLine).toBe('Made 1 Dec 2026 · player not named');
    expect(model.title).toBe('Coach report – Gearwright Artifacts (X)');
    expect(model.fileName).toBe('gearwright-artifacts-x-coach-2026-11-23.pdf');
    expect(model.footerNote).toBe("Opponents' names hidden · Game dates are local time");
    expect(coachReportModel(coachData(), options({ nickname: '  Coach Pip  ' })).madeLine).toBe('Made 1 Dec 2026 · Coach Pip');
    expect(coachReportModel(coachData({ deck: null, format_label: null }), options()).deckTitle).toBe('All decks');
  });

  it('keeps the computed standouts and the matchups with their bars', () => {
    const model = coachReportModel(coachData(), options());
    expect(model.summary?.standouts.map((item) => item.title)).toEqual([
      'Better on the draw.',
      '7–0 against Mono-White Auras,',
      '0–2 against Dimir Doomsday and Temur Kona.',
    ]);
    expect(model.summary?.matchups.map((row) => [row.name, row.record, row.winShare])).toEqual([
      ['Mono-White Auras', '7–0', 1],
      ['Mono-Green Landfall', '2–2', 0.5],
      ['Dimir Doomsday', '0–2', 0],
      ['Not named', '1–2', 1 / 3],
    ]);
    expect(model.summary?.matchupsRest).toBe('29 more decks, 29 games: 16–13');
    expect(model.summary?.drawText).toBe(
      "Lands seen per game against the deck's expected rate (23 lands in 60): flood in 2 games (a loss), mana screw in 1 game (no loss), no flag in the other 43 games. Mana explains at most 1 of the 19 losses.",
    );
  });

  it('lists every loss, newest first, ten of them on page 1', () => {
    const data = coachData();
    const model = coachReportModel(data, options());
    expect(model.losses).toHaveLength(data.loss_games.length);
    expect(model.losses.map((row) => row.gameId)).toEqual(data.loss_games.map((loss) => loss.game_id));
    expect(model.latestLosses).toHaveLength(LATEST_LOSSES);
    expect(model.pageNote).toBe('Page 2: all 19 losses.');
    expect(model.notedLosses?.map((row) => row.gameId)).toEqual(['game-1', 'game-4']);
    const row = model.losses[1];
    expect(row).toMatchObject({
      date: '22 Nov',
      opponent: 'Rakdos Aggro',
      colors: 'BR',
      order: 'Draw',
      ending: 'reached 0 life',
      life: '0–13',
      lands: '5 / 6.3',
      headline: '22 Nov · vs Rakdos Aggro · turn 9 · you reached 0 life',
      tags: ['Shuffler'],
    });
    // A loss without a deck name reads as its colours' name.
    expect(model.losses[5].opponent).toBe('Rakdos');
    expect(model.losses[5].flags).toEqual(['Screw', 'Streak']);
  });

  it('lists only the noted losses, or none, as chosen', () => {
    const notes = coachReportModel(coachData(), options({ include: { summary: true, losses: 'notes', turnTables: true } }));
    expect(notes.losses.map((row) => row.gameId)).toEqual(['game-1', 'game-4']);
    expect(notes.pageNote).toBe('Page 2: the 2 losses with your notes. Then each loss turn by turn.');
    expect(notes.turnGameIds).toEqual(['game-1', 'game-4']);
    const none = coachReportModel(coachData(), options({ include: { summary: true, losses: 'none', turnTables: true } }));
    expect(none.losses).toEqual([]);
    expect(none.notedLosses).toBeNull();
    expect(none.turnGameIds).toEqual([]);
    const noSummary = coachReportModel(coachData(), options({ include: { summary: false, losses: 'all', turnTables: false } }));
    expect(noSummary.summary).toBeNull();
  });

  it('never adds a name: what the server hid stays hidden', () => {
    const data = coachData();
    data.loss_games[0] = coachLoss(0, { note: 'Opponent kept seven and curved out.', tags: ['Opponent'] });
    const model = coachReportModel(data, options());
    const text = JSON.stringify(model);
    expect(model.losses[0].note).toBe('Opponent kept seven and curved out.');
    expect(text).not.toMatch(/player_name|display_name/);
    expect(coachReportModel(data, options({ hideNames: false })).footerNote).toBe("Opponents' names shown · Game dates are local time");
  });

  it('writes a period across a year in full', () => {
    expect(periodText('2025-12-30T10:00:00', '2026-01-02T10:00:00')).toBe('30 Dec 2025 – 2 Jan 2026');
    expect(periodText('2026-11-02T10:00:00', '2026-11-02T22:00:00')).toBe('2 Nov 2026');
    expect(periodText(null, null)).toBe('');
  });
});

describe('saved second opinions', () => {
  const review = {
    game_id: 'game-1',
    started_at: '2026-11-22T20:11:00',
    opponent_deck: 'Rakdos Aggro',
    colors: 'BR',
    provider: 'openai',
    provider_label: 'OpenAI',
    model: 'gpt-6-luna',
    created_at: '2026-12-01T21:40:00',
    status: 'structured' as const,
    question: 'Keep or mulligan?',
    verdict: 'You lost the race on turn 6.',
    answer: 'Keep.',
    moments: [{ turn: 6, title: 'The race', what_happened: 'They attacked for 5.', assessment: 'mistake', advice: 'Block.' }],
    takeaways: ['Block earlier.'],
    text: null,
  };
  const opts = (reviews: boolean) => ({
    theme: 'light' as const,
    hideNames: true,
    include: { summary: true, losses: 'all' as const, turnTables: false, reviews },
    fileBase: 'x',
    madeAt: new Date(2026, 11, 1),
  });

  it('marks each one AI, with its model and date', () => {
    const model = coachReportModel(coachData({ reviews: [review, { ...review, game_id: 'game-2', status: 'plain', verdict: null, moments: [], takeaways: [], text: 'Plain words.' }] }), opts(true));
    expect(model.reviews).toHaveLength(2);
    for (const row of model.reviews) {
      expect(row.mark).toBe('AI');
      expect(row.label).toBe('An AI opinion from the game log, gpt-6-luna, 1 Dec 2026');
    }
    expect(model.reviews[0].heading).toBe('22 Nov · vs Rakdos Aggro');
    expect(model.reviews[0].moments).toEqual([
      { turn: 6, owner: null, title: 'The race', assessment: 'mistake', tag: 'Mistake', whatHappened: 'They attacked for 5.', advice: 'Block.' },
    ]);
    expect(model.reviews[0].text).toBeNull();
    expect(model.reviews[1].text).toEqual(['Plain words.']);
    expect(model.reviewTeaser).toBe(model.reviews[0]);
    expect(model.pageNote).toContain('2 saved second opinions (AI) in full after the losses.');
  });

  it('leaves them out unless asked for', () => {
    const model = coachReportModel(coachData({ reviews: [review] }), opts(false));
    expect(model.reviews).toEqual([]);
    expect(model.reviewTeaser).toBeNull();
  });

  it("marks the deck's losses review AI, with its losses by letter, and only when asked for", () => {
    const losses_review = {
        provider: 'openai',
        provider_label: 'OpenAI',
        model: 'gpt-6-luna',
        created_at: '2026-12-01T21:52:00',
        status: 'structured' as const,
        losses_sent: 2,
        losses_total: 19,
        summary: 'Control decks outlast you.',
        patterns: [{ title: 'Full life, no way through', games: ['A', 'B'], explanation: 'You conceded at high life.', kind: 'matchup', advice: 'Keep a threat back.' }],
        luck_note: 'Lands were close to the rate.',
        next_steps: ['Watch game A in the replay.'],
        text: null,
        games: [
          { letter: 'A', game_id: 'game-0', started_at: '2026-11-23T20:10:00', opponent_deck: 'Selesnya Counters', colors: 'GW', went_first: null, total_turns: 8, outcome_reason: 'You conceded' },
          { letter: 'B', game_id: 'game-1', started_at: '2026-11-22T20:11:00', opponent_deck: null, colors: 'BR', went_first: false, total_turns: null, outcome_reason: 'You reached 0 life' },
        ],
      };
    const model = coachReportModel(coachData({ losses_review }), opts(true));
    const row = model.lossesReview!;
    expect(row.mark).toBe('AI');
    expect(row.heading).toBe('Your 2 newest losses of 19, read together');
    expect(row.label).toBe('An AI opinion from game summaries, gpt-6-luna, 1 Dec 2026');
    expect(row.patterns).toEqual([
      { title: 'Full life, no way through', games: 'A B', kind: 'Matchup', text: 'You conceded at high life. Try: Keep a threat back.' },
    ]);
    expect(row.key).toEqual([
      { letter: 'A', text: '23 Nov · vs Selesnya Counters · turn 8' },
      { letter: 'B', text: '22 Nov · vs Rakdos' },
    ]);
    expect(model.pageNote).toContain('1 saved second opinion (AI) in full after the losses.');
    expect(coachReportModel(coachData({ losses_review }), opts(false)).lossesReview).toBeNull();
  });
});
