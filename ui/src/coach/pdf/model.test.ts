import { describe, expect, it } from 'vitest';
import { coachReportModel, LATEST_GAMES, matchResultText, newestCut, periodText, type CoachListItem, type CoachReportOptions } from './model';
import { bo3Game, coachBo3Data, coachBothData, coachData, coachLoss } from './testData';

const options = (extra: Partial<CoachReportOptions> = {}): CoachReportOptions => ({
  theme: 'light',
  hideNames: true,
  include: { summary: true, losses: 'all', turnTables: false },
  fileBase: 'gearwright-artifacts-x-report-2026-11-23',
  madeAt: new Date(2026, 11, 1, 9, 30),
  ...extra,
});

describe('deck report model', () => {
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
    expect(model.title).toBe('Deck Report – Gearwright Artifacts (X)');
    expect(model.fileName).toBe('gearwright-artifacts-x-report-2026-11-23.pdf');
    expect(model.footerNote).toBe("Opponents' names hidden · Game dates are local time");
    expect(coachReportModel(coachData(), options({ nickname: '  Coach Pip  ' })).madeLine).toBe('Made 1 Dec 2026 · Coach Pip');
    expect(coachReportModel(coachData({ deck: null, format_label: null }), options()).deckTitle).toBe('All decks');
  });

  it('heads the newest N games with the count once, and reads as every game when none was left out', () => {
    const period = { ...coachData().period, newest: 25, of: 140 };
    const cut = coachReportModel(coachData({ games: 25, period }), options());
    expect(cut.subLine).toBe('Standard Best-of-1 · Newest 25 games · 26 Oct – 23 Nov 2026');
    expect(cut.inScope).toBe('in these 25 games');
    expect(cut.words.none).toBe('No losses in these 25 games.');
    expect(newestCut(period)).toEqual({ newest: 25, of: 140 });
    // 25 asked for, 17 recorded: the report holds every game and reads as one.
    const whole = coachReportModel(coachData({ games: 17, period: { ...period, of: 17 } }), options());
    expect(whole.subLine).toBe('Standard Best-of-1 · 26 Oct – 23 Nov 2026 · 17 games');
    expect(whole.inScope).toBe('in this period');
    expect(whole.words.none).toBe('No losses in this period.');
    expect(newestCut(coachData().period)).toBeNull();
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
    expect(model.games).toHaveLength(data.loss_games.length);
    expect(model.games.map((row) => row.gameId)).toEqual(data.loss_games.map((loss) => loss.game_id));
    expect(model.latestGames).toHaveLength(LATEST_GAMES);
    expect(model.pageNote).toBe('Page 2: all 19 losses.');
    expect(model.notedGames?.map((row) => row.gameId)).toEqual(['game-1', 'game-4']);
    const row = model.games[1];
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
    expect(model.games[5].opponent).toBe('Rakdos');
    expect(model.games[5].flags).toEqual(['Screw', 'Streak']);
  });

  it('lists only the noted losses, or none, as chosen', () => {
    const notes = coachReportModel(coachData(), options({ include: { summary: true, losses: 'notes', turnTables: true } }));
    expect(notes.games.map((row) => row.gameId)).toEqual(['game-1', 'game-4']);
    expect(notes.pageNote).toBe('Page 2: the 2 losses with your notes. Then each loss turn by turn.');
    expect(notes.turnGameIds).toEqual(['game-1', 'game-4']);
    const none = coachReportModel(coachData(), options({ include: { summary: true, losses: 'none', turnTables: true } }));
    expect(none.games).toEqual([]);
    expect(none.notedGames).toBeNull();
    expect(none.turnGameIds).toEqual([]);
    const noSummary = coachReportModel(coachData(), options({ include: { summary: false, losses: 'all', turnTables: false } }));
    expect(noSummary.summary).toBeNull();
  });

  it('never adds a name: what the server hid stays hidden', () => {
    const data = coachData();
    data.loss_games[0] = coachLoss(0, { note: 'Opponent kept seven and curved out.', tags: ['Opponent'] });
    const model = coachReportModel(data, options());
    const text = JSON.stringify(model);
    expect(model.games[0].note).toBe('Opponent kept seven and curved out.');
    expect(text).not.toMatch(/player_name|display_name/);
    expect(coachReportModel(data, options({ hideNames: false })).footerNote).toBe("Opponents' names shown · Game dates are local time");
  });

  it('writes a period across a year in full', () => {
    expect(periodText('2025-12-30T10:00:00', '2026-01-02T10:00:00')).toBe('30 Dec 2025 – 2 Jan 2026');
    expect(periodText('2026-11-02T10:00:00', '2026-11-02T22:00:00')).toBe('2 Nov 2026');
    expect(periodText(null, null)).toBe('');
  });
});

describe('saved AI Coach answers', () => {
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
    expect(model.pageNote).toContain('2 saved AI Coach answers in full after the losses.');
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
    expect(model.pageNote).toContain('1 saved AI Coach answer in full after the losses.');
    expect(coachReportModel(coachData({ losses_review }), opts(false)).lossesReview).toBeNull();
  });
});

describe('wins, losses or both', () => {
  const pick = (results: 'losses' | 'wins' | 'both', extra: Partial<CoachReportOptions['include']> = {}) =>
    options({ include: { summary: true, losses: 'all', turnTables: false, results, ...extra } });

  it('lists the losses alone by default, even when the payload has wins', () => {
    const plain = coachReportModel(coachData(), options());
    const withWins = coachReportModel(coachBothData(), options());
    expect(withWins.results).toBe('losses');
    expect(withWins.marks).toBe(false);
    expect(withWins.games.map((row) => row.gameId)).toEqual(plain.games.map((row) => row.gameId));
    expect(withWins.games.every((row) => row.result === 'loss')).toBe(true);
    expect(withWins.words.latest).toBe('Latest losses');
    expect(withWins.pageNote).toBe(plain.pageNote);
  });

  it('lists the wins, newest first, in the wins’ words', () => {
    const data = coachBothData();
    const model = coachReportModel(data, pick('wins'));
    expect(model.games.map((row) => row.gameId)).toEqual(data.win_games!.map((game) => game.game_id));
    expect(model.games.every((row) => row.result === 'win')).toBe(true);
    expect(model.gameCount).toBe(6);
    expect(model.pageNote).toBe('Page 2: all 6 wins.');
    expect(model.words).toMatchObject({ latest: 'Latest wins', noted: 'Wins with your notes', every: 'Every win', none: 'No wins in this period.' });
    expect(model.notedGames?.map((row) => row.gameId)).toEqual(['win-1']);
    expect(model.games[0]).toMatchObject({
      ending: 'opp. conceded',
      life: '12–9',
      headline: '23 Nov · vs Rakdos Aggro · turn 8 · opponent conceded',
      title: '23 Nov · vs Rakdos Aggro',
    });
    expect(model.games[1].ending).toBe('opp. reached 0 life');
    const notes = coachReportModel(data, pick('wins', { losses: 'notes', turnTables: true }));
    expect(notes.pageNote).toBe('Page 2: the 1 win with your notes. Then each win turn by turn.');
    expect(notes.turnGameIds).toEqual(['win-1']);
    expect(coachReportModel(coachBothData({ win_games: [] }), pick('wins')).words.none).toBe('No wins in this period.');
  });

  it('merges both into one list, newest first, each marked won or lost', () => {
    const model = coachReportModel(coachBothData(), pick('both'));
    expect(model.marks).toBe(true);
    expect(model.games).toHaveLength(25);
    expect(model.games.slice(0, 5).map((row) => [row.gameId, row.result])).toEqual([
      ['win-0', 'win'],
      ['game-0', 'loss'],
      ['game-1', 'loss'],
      ['win-1', 'win'],
      ['game-2', 'loss'],
    ]);
    expect(model.latestGames).toHaveLength(LATEST_GAMES);
    expect(model.pageNote).toBe('Page 2: all 6 wins and 19 losses.');
    expect(model.words).toMatchObject({ latest: 'Latest games', noted: 'Games with your notes', every: 'Every win and loss' });
    expect(model.games[0].headline).toBe('23 Nov · Won vs Rakdos Aggro · turn 8 · opponent conceded');
    expect(model.games[1].headline).toBe('23 Nov · Lost vs Selesnya Counters · turn 8 · you conceded');
    expect(model.games[0].title).toBe('23 Nov · Won vs Rakdos Aggro');
    expect(model.notedGames?.map((row) => row.gameId)).toEqual(['game-1', 'win-1', 'game-4']);
    const notes = coachReportModel(coachBothData(), pick('both', { losses: 'notes', turnTables: true }));
    expect(notes.pageNote).toBe('Page 2: the 3 games with your notes. Then each game turn by turn.');
  });

  it("prints a win's saved review with the wins, and the losses review only with the losses", () => {
    const review = (gameId: string, startedAt: string) => ({
      game_id: gameId,
      started_at: startedAt,
      opponent_deck: 'Rakdos Aggro',
      colors: 'BR',
      provider: 'openai',
      provider_label: 'OpenAI',
      model: 'gpt-6-luna',
      created_at: '2026-12-01T21:40:00',
      status: 'structured' as const,
      question: null,
      verdict: 'A clean race.',
      answer: null,
      moments: [],
      takeaways: [],
      text: null,
    });
    const losses_review = {
      provider: 'openai',
      provider_label: 'OpenAI',
      model: 'gpt-6-luna',
      created_at: '2026-12-01T21:52:00',
      status: 'structured' as const,
      losses_sent: 2,
      losses_total: 19,
      summary: 'Control decks outlast you.',
      patterns: [],
      luck_note: null,
      next_steps: [],
      text: null,
      games: [],
    };
    const data = coachBothData({
      reviews: [review('game-1', '2026-11-22T20:11:00')],
      win_reviews: [review('win-0', '2026-11-23T21:00:00')],
      losses_review,
    });
    const both = coachReportModel(data, pick('both', { reviews: true }));
    expect(both.reviews.map((row) => [row.gameId, row.heading])).toEqual([
      ['win-0', '23 Nov · Won vs Rakdos Aggro'],
      ['game-1', '22 Nov · Lost vs Rakdos Aggro'],
    ]);
    expect(both.lossesReview).not.toBeNull();
    expect(both.pageNote).toBe('Page 2: all 6 wins and 19 losses. 3 saved AI Coach answers in full after the games.');
    const wins = coachReportModel(data, pick('wins', { reviews: true }));
    expect(wins.reviews.map((row) => [row.gameId, row.heading])).toEqual([['win-0', '23 Nov · vs Rakdos Aggro']]);
    expect(wins.lossesReview).toBeNull();
    const losses = coachReportModel(data, pick('losses', { reviews: true }));
    expect(losses.reviews.map((row) => row.gameId)).toEqual(['game-1']);
    expect(losses.lossesReview).not.toBeNull();
  });

  describe('best-of-three matches', () => {
    const pickBo3 = (results: 'losses' | 'wins' | 'both', losses: 'all' | 'notes' = 'all') =>
      options({ include: { summary: true, losses, turnTables: false, results } });
    /** Each entry as "game id" or "match: line words [game ids]". */
    const shape = (items: CoachListItem[]) =>
      items.map((item) =>
        item.kind === 'game'
          ? item.row.gameId
          : `${item.line.date} ${item.line.opponent} ${item.line.colors}: ${item.line.resultText}${item.line.listedText ? ` (${item.line.listedText})` : ''} [${item.rows
              .map((row) => `${row.gameTag} ${row.gameId}`)
              .join(', ')}]`,
      );

    it('words a match by the one rule, from the whole match', () => {
      const tally = (wins: number, losses: number, result: 'win' | 'loss' | 'draw' | null) => ({
        match_wins: wins,
        match_losses: losses,
        match_result: result,
      });
      expect(matchResultText(tally(2, 1, 'win'))).toBe('Match won 2–1');
      expect(matchResultText(tally(0, 2, 'loss'))).toBe('Match lost 0–2');
      // Won game 1, then left the match: Arena says lost.
      expect(matchResultText(tally(1, 0, 'loss'))).toBe('Match lost · game score 1–0, ended early');
      expect(matchResultText(tally(1, 1, 'win'))).toBe('Match won · game score 1–1, ended early');
      // No result yet: the game score alone, never a guess from who is ahead.
      expect(matchResultText(tally(1, 0, null))).toBe('Game score 1–0');
      expect(matchResultText(tally(1, 1, 'draw'))).toBe('Match drawn 1–1');
    });

    it('groups the listed losses of a match under its line, newest match first', () => {
      const model = coachReportModel(coachBo3Data(), pickBo3('losses'));
      const items = shape(model.listItems);
      expect(items.slice(0, 3)).toEqual([
        'game-0',
        // Its newest listed game (game 3, 22:40) puts it before game-1 (20:11); inside, playing order.
        '22 Nov Izzet Spellslinger UR: Match lost 1–2 (2 of 3 games listed) [G1 m-a-1, G3 m-a-3]',
        'game-1',
      ]);
      expect(items).toContain('20 Nov Izzet Spellslinger UR: Match lost 0–2 [G1 m-b-1, G2 m-b-2]');
      expect(items).toContain('16 Nov Izzet Spellslinger UR: Game score 0–1 [G1 m-d-1]');
      // The match was won; only its lost game is listed.
      expect(items).toContain('14 Nov Izzet Spellslinger UR: Match won 2–1 (1 of 3 games listed) [G2 m-e-2]');
      // Counts and words still count games.
      expect(model.games).toHaveLength(25);
      expect(model.pageNote).toBe('Page 2: all 25 losses.');
      expect(model.listItems.flatMap((item) => (item.kind === 'game' ? [item.row] : item.rows))).toHaveLength(25);
      // A Bo1 game stays a single row.
      expect(model.listItems.filter((item) => item.kind === 'game')).toHaveLength(19);
    });

    it('lists the whole match with wins and losses, and the match that ended early', () => {
      const model = coachReportModel(coachBo3Data(), pickBo3('both'));
      const items = shape(model.listItems);
      expect(items).toContain('22 Nov Izzet Spellslinger UR: Match lost 1–2 [G1 m-a-1, G2 m-a-2, G3 m-a-3]');
      expect(items).toContain('18 Nov Izzet Spellslinger UR: Match lost · game score 1–0, ended early [G1 m-c-1]');
      expect(items).toContain('14 Nov Izzet Spellslinger UR: Match won 2–1 [G1 m-e-1, G2 m-e-2, G3 m-e-3]');
      const group = model.listItems.find((item) => item.kind === 'match' && item.key === 'm-a');
      expect(group?.kind === 'match' && group.rows.map((row) => row.result)).toEqual(['loss', 'win', 'loss']);
      expect(group?.kind === 'match' && group.line.result).toBe('loss');
      expect(model.pageNote).toBe('Page 2: all 10 wins and 25 losses.');
    });

    it('groups only the games with notes when only those are listed', () => {
      const model = coachReportModel(coachBo3Data(), pickBo3('losses', 'notes'));
      expect(shape(model.listItems)).toEqual([
        '22 Nov Izzet Spellslinger UR: Match lost 1–2 (1 of 3 games listed) [G3 m-a-3]',
        'game-1',
        'game-4',
      ]);
    });

    it('says the game number on page 1, in the noted headline, turn tables and AI Coach headings', () => {
      const data = coachBo3Data({
        reviews: [
          {
            game_id: 'm-a-3',
            started_at: '2026-11-22T22:40:00',
            opponent_deck: 'Izzet Spellslinger',
            colors: 'UR',
            provider: 'openai',
            provider_label: 'OpenAI',
            model: 'gpt-6-luna',
            created_at: '2026-12-01T21:40:00',
            status: 'structured',
            question: null,
            verdict: 'A slow hand.',
            answer: null,
            moments: [],
            takeaways: [],
            text: null,
          },
        ],
      });
      const model = coachReportModel(data, options({ include: { summary: true, losses: 'all', turnTables: true, reviews: true } }));
      const latest = model.latestGames[1];
      expect([latest.gameId, latest.gameTag, latest.game]).toEqual(['m-a-3', 'G3', 3]);
      expect(latest.headline).toBe('22 Nov · vs Izzet Spellslinger · game 3 of a Bo3 · turn 8 · you conceded');
      expect(latest.title).toBe('22 Nov · vs Izzet Spellslinger · game 3');
      expect(model.notedGames?.find((row) => row.gameId === 'm-a-3')?.headline).toBe(latest.headline);
      expect(model.reviews[0].heading).toBe('22 Nov · vs Izzet Spellslinger · game 3');
      // A Bo1 game says none of it.
      const bo1 = model.games.find((row) => row.gameId === 'game-0');
      expect([bo1?.gameTag, bo1?.game, bo1?.title]).toEqual([null, null, '23 Nov · vs Selesnya Counters']);
    });

    it('leaves a payload without the match fields one row a game', () => {
      const old = coachData({
        loss_games: [bo3Game('m-x', 1, 'loss', '2026-11-22T22:00:00', { games: 2, wins: 0, losses: 2, result: 'loss' }, { match_id: undefined })],
      });
      const model = coachReportModel(old, options());
      expect(model.listItems.map((item) => item.kind)).toEqual(['game']);
      expect(model.games[0].gameTag).toBe('G1');
    });
  });
});
