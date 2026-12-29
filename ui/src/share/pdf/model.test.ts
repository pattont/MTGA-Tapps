import { describe, expect, it } from 'vitest';
import { describeEnding, reasonText } from './ending';
import { buildReportModel } from './model';
import { shareFileBase } from '../fileName';
import { shareGameFromDetail } from '../shareGame';
import { shareableNote } from '../templates';
import { cleanCardName, printable, printableName, queueText, reportFileName } from './text';
import { containsName } from '../names';
import { baseDetail, baseShare, izzetDeckCards, longGame, row, savedReview } from './testGames';
import { biggestHit, buildTurns } from './turns';

const light = { theme: 'light' as const, hideOpponentName: false };

describe('report file name', () => {
  it('is your deck vs their deck and the day, lower case, tags in parentheses dropped', () => {
    expect(reportFileName('Mono Blue Eluge (Reddit)', 'Mono-Red Burn', '2026-08-12T23:22:08')).toBe(
      'mono-blue-eluge-vs-mono-red-burn-2026-08-12.pdf',
    );
    expect(reportFileName('Izzet Spells (2) (X)', 'Dimir', '2026-01-02T00:00:00')).toBe('izzet-spells-vs-dimir-2026-01-02.pdf');
    expect(reportFileName("Lórien's  Elves!!", null, '2026-01-02')).toBe('lorien-s-elves-vs-opponent-2026-01-02.pdf');
    expect(reportFileName(null, '', '')).toBe('my-deck-vs-opponent.pdf');
  });

  it('is the exported video’s name with .pdf: one rule for both files', () => {
    for (const [yours, theirs, date] of [
      ['Gearwright Artifacts (X)', 'Temur Battlecrier', '2026-10-27T23:52:40'],
      ['Izzet Spells (2) (X)', null, '2026-01-02'],
      ["Lórien's  Elves!!", '(X)', ''],
    ] as const) {
      expect(reportFileName(yours, theirs, date)).toBe(`${shareFileBase(yours, theirs, date)}.pdf`);
    }
  });

  it('never carries the opponent player name', () => {
    const model = buildReportModel(baseDetail(), baseShare(), light);
    expect(model.fileName).toBe('izzet-spells-vs-mono-green-stompy-2026-08-12.pdf');
    const detail = baseDetail();
    detail.opponent.deck_label = null;
    detail.opponent.deck_archetype = null;
    expect(buildReportModel(detail, baseShare(), light).fileName).toBe('izzet-spells-vs-mono-green-2026-08-12.pdf');
    detail.opponent.color_label = null;
    detail.opponent.colors = '';
    const bare = buildReportModel(detail, baseShare(), light);
    expect(bare.fileName).toBe('izzet-spells-vs-opponent-2026-08-12.pdf');
    expect(bare.oppDeck).toBeNull();
  });
});

describe('text the fonts can draw', () => {
  it('keeps Latin text and drops what the font cannot draw', () => {
    expect(printable('Jötun Grunt — 2 − 1 · ok')).toBe('Jötun Grunt — 2 − 1 · ok');
    expect(printable('🔥 Burn 🔥')).toBe('Burn');
    expect(printableName('山田太郎', 'Opponent')).toBe('Opponent');
    expect(printableName('Ana 🙂', 'Opponent')).toBe('Ana');
  });

  it('words queues the way the Share dialog does, Casual for unranked', () => {
    expect(queueText('Standard Best-of-1 (Unranked)')).toBe('Standard BO1 · Casual');
    expect(queueText('Standard Best-of-3 (Ranked)')).toBe('Standard BO3 · Ranked');
    expect(queueText('Premier Draft - MSH')).toBe('Premier Draft · MSH');
    expect(queueText('Brawl')).toBe('Brawl');
    expect(queueText('Brawl (Ranked)')).toBe('Brawl · Ranked');
  });

  it('strips the console type suffix from card names', () => {
    expect(cleanCardName('Opt (Instant)')).toBe('Opt');
    expect(cleanCardName('Eluge, the Shoreless Sea (Creature 7/7)')).toBe('Eluge, the Shoreless Sea');
    expect(cleanCardName('Construct (6/6)')).toBe('Construct (6/6)');
  });
});

describe('how it ended', () => {
  const base = { turn: 12, totalTurns: 12, durationSeconds: 540, yourLife: 7, theirLife: 0 };

  it.each([
    ['win', 'Opponent reached 0 life', 'Victory', 'Opponent reached 0 life on turn 12.', 'WIN', 'Opponent reached 0 life'],
    ['loss', 'You reached 0 life', 'Defeat', 'You reached 0 life on turn 12.', 'LOSS', 'You reached 0 life'],
    ['win', 'Opponent conceded', 'Victory', 'Opponent conceded on turn 12.', 'WIN', 'Opponent conceded'],
    ['loss', 'You conceded', 'Defeat', 'You conceded on turn 12.', 'LOSS', 'You conceded'],
    ['win', 'Opponent conceded/disconnected', 'Victory', 'Opponent conceded or disconnected on turn 12.', 'WIN', 'Opponent conceded or disconnected'],
    ['loss', 'You conceded/left the game', 'Defeat', 'You conceded or left the game on turn 12.', 'LOSS', 'You conceded or left the game'],
    ['loss', 'You got decked (drew from an empty library)', 'Defeat', 'You drew from an empty library on turn 12.', 'LOSS', 'You drew from an empty library'],
    ['loss', 'You lost to DrawFromEmptyLib', 'Defeat', 'You drew from an empty library on turn 12.', 'LOSS', 'You drew from an empty library'],
    ['win', 'Opponent got poisoned (10 counters)', 'Victory', 'Opponent got 10 poison counters on turn 12.', 'WIN', 'Opponent got 10 poison counters'],
    ['win', 'Opponent timed out', 'Victory', 'Opponent timed out on turn 12.', 'WIN', 'Opponent timed out'],
    ['loss', 'ResultReason_Timeout', 'Defeat', 'You timed out on turn 12.', 'LOSS', 'You timed out'],
    ['draw', 'Match ended in a draw', 'Draw', 'The game ended in a draw on turn 12.', 'DRAW', null],
    ['draw', 'Match ended in a forced draw', 'Draw', 'The game ended in a forced draw on turn 12.', 'DRAW', 'Forced draw'],
    ['unknown', 'Winning seat: 3', 'Game over', 'The game ended on turn 12; the result was not recorded.', 'UNKNOWN', 'Result not recorded'],
    [null, null, 'Game over', 'The game ended on turn 12; the result was not recorded.', 'UNKNOWN', 'Result not recorded'],
    ['win', 'Arena reported a win', 'Victory', 'The game ended on turn 12.', 'WIN', null],
  ])('%s / %s', (outcome, reason, headline, sentence, tileWord, tileLine) => {
    const ending = describeEnding({ ...base, outcome, reason });
    expect(ending.headline).toBe(headline);
    expect(ending.sentence).toBe(sentence);
    expect(ending.tileWord).toBe(tileWord);
    expect(ending.tileLine).toBe(tileLine);
    expect(ending.facts).toEqual(['12 turns', '9 min']);
  });

  it('leaves the turn out when it is not known', () => {
    expect(describeEnding({ ...base, turn: null, totalTurns: null, outcome: 'win', reason: 'Opponent conceded' }).sentence).toBe(
      'Opponent conceded.',
    );
    expect(reasonText('unknown', 'win')).toBeNull();
  });
});

describe('turn by turn', () => {
  const turns = () => buildTurns({ timeline: baseDetail().timeline, turns: baseDetail().turns, startingLife: [20, 20] });

  it('puts lands, spells, attacks and counts on the side that made them', () => {
    const rows = turns();
    expect(rows.map((r) => r.turn)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(rows[0].active).toBe('player');
    expect(rows[0].player.items).toEqual([
      { kind: 'land', name: 'Island' },
      { kind: 'cast', name: 'Opt', pt: null, targets: [], countered: false },
    ]);
    expect(rows[0].player.scries).toEqual([1]);
    expect(rows[1].opponent.items[1]).toEqual({ kind: 'cast', name: 'Llanowar Elves', pt: '1/1', targets: [], countered: false });
    expect(rows[2].player.items[1]).toMatchObject({ name: 'Lightning Strike', targets: ['Llanowar Elves'] });
    expect(rows[2].player.discards).toBe(1);
    expect(rows[2].player.draws).toBe(1);
    // Garruk was countered; the counterspell targeted it.
    expect(rows[3].opponent.items[0]).toMatchObject({ name: 'Garruk, Primal Hunter', countered: true });
    expect(rows[3].player.items[0]).toMatchObject({ name: 'Spell Pierce', targets: ['Garruk, Primal Hunter'], countered: false });
    expect(rows[3].opponent.items[1]).toEqual({ kind: 'attack', attackers: [{ name: 'Grizzly Bears', pt: '2/2' }] });
    // Two attack lines in one turn are one attack.
    expect(rows[4].player.items).toEqual([
      {
        kind: 'attack',
        attackers: [
          { name: 'Crackling Drake, Storm Herald', pt: '3/4' },
          { name: 'Sprite Dragon', pt: '5/5' },
        ],
      },
    ]);
    expect(rows[5].opponent.milled).toEqual(['Forest']);
    expect(rows[5].player.items[0]).toMatchObject({ name: 'Lightning Strike', targets: ['opponent'] });
  });

  it('reads life from the life columns, never from the text', () => {
    const rows = turns();
    expect(rows.map((r) => r.life)).toEqual([[20, 20], [20, 20], [20, 20], [14, 20], [14, 12], [14, 0]]);
    expect(rows[3].change).toEqual([-6, 0]);
    expect(rows[5].change).toEqual([0, -12]);
  });

  it('prefers the replay fields of recorded games', () => {
    const timeline = [
      row(3, 'zone', 'player', '[1:00] You: [Opt] left somehow', [20, 20]),
      row(3, 'cast', 'opponent', '[1:01] Opponent: cast [Shock (Instant)] -> [ID 391]', [20, 20]),
    ];
    const facts = {
      [String(timeline[0].id)]: { reason: 'mill', name: 'Opt' },
      [String(timeline[1].id)]: { name: 'Shock', target_roles: ['player' as const] },
    };
    const [rowThree] = buildTurns({ timeline, facts, startingLife: [20, 20] });
    expect(rowThree.player.milled).toEqual(['Opt']);
    expect(rowThree.opponent.items[0]).toMatchObject({ name: 'Shock', targets: ['player'] });
  });

  it('trusts live turn timings, then the printed header, then estimated timings', () => {
    const timeline = [row(1, 'turn', null, 'Turn 1 - YOUR TURN', [20, 20]), row(2, 'turn', null, "Turn 2 - OPPONENT'S TURN", [20, 20])];
    const estimated = [1, 2].map((turn) => ({
      turn_number: turn,
      seat_id: 1,
      role: (turn === 1 ? 'opponent' : 'player') as 'player' | 'opponent',
      started_at: null,
      ended_at: null,
      duration_seconds: 4,
      timing_source: 'estimated_header_events',
    }));
    const rows = buildTurns({ timeline, turns: estimated, startingLife: [20, 20] });
    expect(rows.map((r) => r.active)).toEqual(['player', 'opponent']);
    const live = estimated.map((r) => ({ ...r, timing_source: 'live' }));
    expect(buildTurns({ timeline, turns: live, startingLife: [20, 20] }).map((r) => r.active)).toEqual(['opponent', 'player']);
  });

  it('leaves out a target known only by its object id', () => {
    const [rowOne] = buildTurns({
      timeline: [row(1, 'cast', 'player', '[0:01] You: cast [Shock (Instant)] -> [ID: 204], [opponent]', [20, 20])],
      startingLife: [20, 20],
    });
    expect(rowOne.player.items[0]).toMatchObject({ name: 'Shock', targets: ['opponent'] });
  });

  it('says nothing for a line it does not recognise', () => {
    const rows = buildTurns({
      timeline: [row(1, 'zone', 'player', '[0:01] You: something new happened to [Opt]', [20, 20])],
      startingLife: [20, 20],
    });
    expect(rows[0].player).toEqual({ items: [], draws: 0, discards: 0, milled: [], found: [], scries: [] });
  });

  it('finds the biggest single hit and the source the line names', () => {
    expect(biggestHit(baseDetail().timeline, 20)).toEqual({ amount: 12, turn: 6, source: 'Lightning Strike' });
    expect(biggestHit([], 20)).toBeNull();
  });
});

describe('report model', () => {
  it('uses the Mana Screw tone only when it is the displayed verdict', () => {
    const detail = baseDetail();
    detail.draw_quality.is_screw = true;
    const status = () => buildReportModel(detail, baseShare(), light).tiles.find((tile) => tile.label === 'Draw Status');
    expect(status()).toMatchObject({ value: 'Mana Screw', tone: 'drawScrew' });
    detail.draw_quality.is_flood = true;
    expect(status()).toEqual({ label: 'Draw Status', value: 'Flood', extra: null });
  });

  it('shapes the header, the hand, the numbers and the notes', () => {
    const m = buildReportModel(baseDetail(), baseShare(), light);
    expect(m.dateText).toBe('Wed, Aug 12, 2026 · 9:05 PM');
    // Trailing tags dropped, as in the post: "Izzet Spells (2)" reads "Izzet Spells".
    expect(m.myDeck).toBe('Izzet Spells');
    expect(m.myColors).toBe('UR');
    expect(m.opponentName).toBe('Quillfeather');
    expect(m.oppDeck).toBe('Mono-Green Stompy');
    expect(m.oppDeckNote).toBe('Named by Deck AI');
    expect(m.formatText).toBe('Standard BO1 · Casual');
    expect(m.turnOrder).toBe('play');
    expect(m.lengthText).toBe('10 min · 6 turns');
    expect(m.hand).toEqual({ cards: ['Opt', 'Island', 'Mountain', 'Lightning Strike', 'Spell Pierce', 'Steam Vents', 'Opt'], label: 'Kept 7 · No mulligan' });
    expect(m.images).toEqual({
      cards: ['Opt', 'Island', 'Mountain', 'Lightning Strike', 'Spell Pierce', 'Steam Vents'],
      art: ['Lightning Strike', 'Garruk, Primal Hunter'],
    });
    expect(m.compare).toContainEqual(['Mulligans', '0', '1']);
    // Life lost, never damage_dealt (40 in this fixture).
    expect(m.compare).toContainEqual(['Life lost', '6', '20']);
    expect(m.compare).not.toContainEqual(expect.arrayContaining(['40']));
    expect(m.compare).toContainEqual(['Avg turn', '1m 07s', '50 sec']);
    expect(m.tiles).toEqual([
      { label: 'Total Cards Seen', value: '11', extra: null },
      { label: 'Lands Seen (36%)', value: '4', extra: 'expected 4.4' },
      { label: 'Draw Status', value: 'Normal', extra: null },
      { label: 'Biggest Hit', value: '12', extra: 'Lightning Strike, turn 6' },
    ]);
    expect(m.note).toEqual({ paragraphs: ['Kept a two-lander.', 'Topdecked the burn spell.'], tags: ['close'] });
    expect(m.lifePoints?.[0]).toEqual([20, 20]);
    expect(m.ending).toMatchObject({ result: 'win', sentence: 'Opponent reached 0 life on turn 6.', yourLife: 14, theirLife: 0 });
    expect(m.title).toBe('Game report – Izzet Spells vs Quillfeather');
    expect(m.fileName).toBe('izzet-spells-vs-mono-green-stompy-2026-08-12.pdf');
    expect(m.cardMana['Kitchen Finks']).toBe('{1}{G/W}{G/W}');
  });

  it('hides the opponent name everywhere, the note and the title included', () => {
    const detail = baseDetail();
    detail.annotation = { game_id: 'game-a', note: 'quillfeather punted. Then Quillfeather\'s deck flooded.', tags: ['vs Quillfeather'] };
    const m = buildReportModel(detail, baseShare(), { theme: 'dark', hideOpponentName: true });
    expect(m.opponentName).toBe('Opponent');
    expect(m.title).toBe('Game report – Izzet Spells vs Opponent');
    // The note and tags follow the post's rule (share/names): "my opponent", "My" opening a sentence.
    expect(m.note).toEqual({ paragraphs: ['My opponent punted. Then my opponent\'s deck flooded.'], tags: ['vs my opponent'] });
    expect(JSON.stringify(m)).not.toMatch(/quillfeather/i);
  });

  it('takes the names out of the note exactly as the X post does', () => {
    const detail = baseDetail();
    const note = 'Quillfeather topdecked the out. Tapps Tracker caught my misclick.';
    detail.annotation = { game_id: 'game-a', note, tags: [] };
    detail.player.display_name = 'Tapps';
    const m = buildReportModel(detail, baseShare(), { theme: 'light', hideOpponentName: true });
    const post = shareableNote({ ...shareGameFromDetail(detail), note }, true);
    expect(m.note?.paragraphs).toEqual([post]);
    expect(post).toBe('My opponent topdecked the out. Tapps Tracker caught my misclick.');
    // Shown when you allow it.
    expect(buildReportModel(detail, baseShare(), light).note?.paragraphs[0]).toContain('Quillfeather topdecked');
  });

  it('says the stored reason, not the merged one', () => {
    const detail = baseDetail();
    detail.game.outcome_reason = 'Opponent conceded';
    const m = buildReportModel(detail, { ...baseShare(), outcome_reason: 'Opponent conceded/disconnected' }, light);
    expect(m.ending.tileLine).toBe('Opponent conceded or disconnected');
  });

  it('handles a mulligan, no opening hand and no note', () => {
    const detail = baseDetail();
    detail.player.mulligans = 1;
    detail.opening_hand = detail.opening_hand.slice(0, 6);
    expect(buildReportModel(detail, baseShare(), light).hand?.label).toBe('Kept 6 · 1 mulligan');
    detail.opening_hand = [];
    detail.annotation = { game_id: 'game-a', note: '  ', tags: [] };
    const m = buildReportModel(detail, baseShare(), light);
    expect(m.hand).toBeNull();
    expect(m.note).toBeNull();
    expect(m.images.cards).toEqual([]);
  });

  it('prints the reasons picked on the game beside the note, each once', () => {
    const detail = baseDetail();
    // Tags from before they became reasons, then the reasons, without repeats.
    detail.annotation = { game_id: 'game-a', note: 'Kept a two-lander.', tags: ['mana-screw'] };
    detail.reasons = ['Mana screw', 'Bad keep'];
    expect(buildReportModel(detail, baseShare(), light).note).toEqual({
      paragraphs: ['Kept a two-lander.'],
      tags: ['mana-screw', 'Bad keep'],
    });
    // A reason alone is enough for the Notes block.
    detail.annotation = undefined;
    expect(buildReportModel(detail, baseShare(), light).note).toEqual({ paragraphs: [], tags: ['Mana screw', 'Bad keep'] });
  });

  it('leaves the turn sections out of a game with no timeline', () => {
    const detail = baseDetail();
    detail.timeline = [];
    const m = buildReportModel(detail, { ...baseShare(), ended_turn: null }, light);
    expect(m.turns).toEqual([]);
    expect(m.lifePoints).toBeNull();
    expect(m.tiles.map((t) => t.label)).toEqual(['Total Cards Seen', 'Lands Seen (36%)', 'Draw Status', 'Longest Land Streak']);
    expect(m.ending.sentence).toBe('Opponent reached 0 life on turn 6.');
  });

  it('names a Bo3 game in its match', () => {
    const detail = baseDetail();
    detail.game.best_of = 3;
    detail.game.game_number = 2;
    detail.game.format_label = 'Standard Best-of-3 (Ranked)';
    detail.match_games = [1, 2, 3].map((n) => ({ game_id: `g${n}`, game_number: n, outcome: 'win', started_at: null, duration_seconds: 1, total_turns: 1 }));
    expect(buildReportModel(detail, baseShare(), light).formatText).toBe('Standard BO3 · Ranked · Game 2 of 3');
    detail.match_games = [];
    expect(buildReportModel(detail, baseShare(), light).formatText).toBe('Standard BO3 · Ranked · Game 2');
  });

  it('shows Brawl commanders and starts the life chart at 25', () => {
    const { detail, share } = longGame(30);
    const m = buildReportModel(detail, share, light);
    expect(m.myCommanders).toEqual(['Niv-Mizzet, Parun']);
    expect(m.oppCommanders).toEqual(['Ezuri, Renegade Leader']);
    expect(m.startingLife).toEqual([25, 25]);
    expect(m.lifePoints?.[0]).toEqual([25, 25]);
    expect(m.formatText).toBe('Brawl');
    expect(m.turns).toHaveLength(30);
    expect(m.ending).toMatchObject({ result: 'loss', sentence: 'You conceded on turn 30.' });
    // Their deck is their commander, with no "Named by" note; the file name too.
    expect(m.oppDeck).toBe('Ezuri, Renegade Leader');
    expect(m.oppDeckNote).toBeNull();
    expect(m.fileName).toContain('-vs-ezuri-renegade-leader-');
  });

  it('keeps a limited event label and an opponent known only by colour', () => {
    const detail = baseDetail();
    detail.game.format_label = 'Premier Draft - MSH';
    detail.opponent.deck_label = 'Mono-Green';
    detail.opponent.deck_label_source = 'colors';
    detail.opponent.deck_archetype = null;
    const m = buildReportModel(detail, baseShare(), light);
    expect(m.formatText).toBe('Premier Draft · MSH');
    expect(m.oppDeck).toBe('Mono-Green');
    expect(m.oppDeckNote).toBeNull();
  });

  it('says an unknown result as unknown', () => {
    const detail = baseDetail();
    detail.game.outcome = null;
    const m = buildReportModel(detail, { ...baseShare(), outcome_reason: 'Life totals: You 3 - 4 Opponent' }, light);
    expect(m.ending).toMatchObject({ result: 'unknown', headline: 'Game over', tileWord: 'UNKNOWN' });
  });
});

describe('report model: one turn number', () => {
  it('names no turn and notes where the log stops when it stops early', () => {
    const detail = baseDetail();
    detail.game.total_turns = 12;
    const m = buildReportModel(detail, { ...baseShare(), ended_turn: 6 }, light);
    expect(m.ending.sentence).not.toMatch(/turn \d/);
    expect(m.turns.length).toBeGreaterThan(0);
    expect(m.turnNote).toBe('The log for this game stops at turn 6.');
    expect(m.turnCount).toBeNull();
  });

  it('leaves out a turn table that runs past the game (another game’s events) and says so', () => {
    const detail = baseDetail();
    detail.game.total_turns = 2;
    const m = buildReportModel(detail, { ...baseShare(), ended_turn: 6 }, light);
    expect(m.turns).toEqual([]);
    expect(m.lifePoints).toBeNull();
    expect(m.turnNote).toBe('Turn by turn is not available for this game.');
    expect(m.ending.sentence).not.toMatch(/turn \d/);
  });

  it('uses the game’s turns, not the log’s, when they agree within one', () => {
    const detail = baseDetail();
    const m = buildReportModel(detail, { ...baseShare(), ended_turn: 40 }, light);
    expect(m.ending.sentence).toBe('Opponent reached 0 life on turn 6.');
    expect(m.turnNote).toBeNull();
    expect(m.turnCount).toBe(6);
  });
});

describe('report model: names', () => {
  it("takes the opponent's name out of their deck name, the title and the file name while hidden", () => {
    const detail = baseDetail();
    detail.opponent.deck_label = "Quillfeather's Stompy";
    const hidden = buildReportModel(detail, baseShare(), { theme: 'dark', hideOpponentName: true });
    expect(hidden.oppDeck).toBe('Stompy');
    expect(hidden.fileName).toBe('izzet-spells-vs-stompy-2026-08-12.pdf');
    expect(JSON.stringify(hidden)).not.toMatch(/quillfeather/i);
    detail.opponent.deck_label = 'Quillfeather';
    expect(buildReportModel(detail, baseShare(), { theme: 'dark', hideOpponentName: true }).oppDeck).toBe('Mono-Green');
    expect(buildReportModel(detail, baseShare(), light).oppDeck).toBe('Quillfeather');
  });

  it('scrubs a note written with decomposed accents and a split name, after composing', () => {
    const detail = baseDetail();
    detail.opponent.display_name = 'José Luis';
    detail.annotation = { game_id: 'game-a', note: 'José\nLuis topdecked. GG josé luis', tags: [] };
    const m = buildReportModel(detail, baseShare(), { theme: 'light', hideOpponentName: true });
    expect(m.note?.paragraphs).toEqual(['My opponent topdecked. GG my opponent']);
  });

  it("leaves the player's own deck name as they named it, even with their own Arena name in it", () => {
    const detail = baseDetail();
    detail.player.deck_name = "Marisol's Izzet";
    const m = buildReportModel(detail, baseShare(), { theme: 'light', hideOpponentName: true });
    expect(m.myDeck).toBe("Marisol's Izzet");
  });
});

describe('report model: the saved AI Coach answer', () => {
  it('is left out unless the dialog passes one, and the rest of the report is unchanged by it', () => {
    const without = buildReportModel(baseDetail(), baseShare(), light);
    expect(without.review).toBeNull();
    expect(buildReportModel(baseDetail(), baseShare(), { ...light, review: null }).review).toBeNull();
    const withIt = buildReportModel(baseDetail(), baseShare(), { ...light, review: savedReview() });
    expect({ ...withIt, review: null }).toEqual(without);
  });

  it('shapes the newest review: marked AI, with its model and date, moments with whose turn it was', () => {
    const detail = baseDetail();
    // Whose turn comes from the log's turn headers; turn 3 has none here.
    detail.timeline.push(row(4, 'turn', null, "Turn 4 - OPPONENT'S TURN", [20, 20]));
    const shaped = buildReportModel(detail, baseShare(), { ...light, review: savedReview() }).review!;
    expect(shaped.mark).toBe('AI');
    expect(shaped.label).toBe('An AI opinion from the game log, gpt-6-luna, 1 Dec 2026');
    expect(shaped.question).toBe('Should I have kept the two-lander?');
    expect(shaped.verdict).toBe('A clean race: the burn spell on turn 6 closed it before Garruk mattered.');
    expect(shaped.answer).toBe('Yes. Two lands and two cheap spells on the play is a keep.');
    expect(shaped.confidence).toBe('medium');
    expect(shaped.moments).toEqual([
      { turn: 3, owner: null, title: 'Strike on the Elves', assessment: 'good', tag: 'Good', whatHappened: 'You spent the burn spell on a mana creature.', advice: null },
      {
        turn: 4,
        owner: 'opponent',
        title: 'Pierce on Garruk',
        assessment: 'mistake',
        tag: 'Mistake',
        whatHappened: 'Spell Pierce countered the planeswalker.',
        advice: 'Hold it one more turn when they have spare mana.',
      },
    ]);
    expect(shaped.takeaways).toEqual(['Burn the mana creature early.', 'Count their open mana before a soft counter.']);
    expect(shaped.limits).toBe("The log does not show the opponent's hand on turn 4.");
    expect(shaped.dropped).toEqual(['a moment at turn 9 (the game had 6 turns)']);
    expect(shaped.text).toBeNull();
  });

  it('prints a plain answer as written, by paragraph, with the question', () => {
    const review = savedReview({ status: 'plain', reply: null, text: 'You won the race.\n\nTurn 4 was the risk.' });
    const row = buildReportModel(baseDetail(), baseShare(), { ...light, review }).review!;
    expect(row.text).toEqual(['You won the race.', 'Turn 4 was the risk.']);
    expect(row.question).toBe('Should I have kept the two-lander?');
    expect(row.verdict).toBeNull();
    expect(row.moments).toEqual([]);
  });

  it('reads an unknown assessment as unclear and drops what the font cannot draw', () => {
    const review = savedReview();
    review.reply!.moments[0] = { ...review.reply!.moments[0], assessment: 'great' as never, title: 'Strike ✨ on the Elves' };
    const row = buildReportModel(baseDetail(), baseShare(), { ...light, review }).review!;
    expect(row.moments[0]).toMatchObject({ assessment: 'unclear', tag: 'Unclear', title: 'Strike on the Elves' });
  });

  // [opponent name, how a review's text writes it]: the forms the share templates are held to.
  const HOSTILE: Array<[string, string]> = [
    ['山田', '昨日山田さんに負けた'],
    ['김철수', '김철수가 이겼다'],
    ['สมชาย', 'แพ้สมชายอีกแล้ว'],
    ['José', 'GG José, well played'],
    // Decomposed: e and a combining accent.
    ['José', 'GG Jose\u0301 again'],
    ["O'Neil", 'O’Neil topdecked'],
    ['İlker', 'ilker topdecked'],
    ['Kim Lee', 'Kim  Lee topdecked and then Kim\nLee won'],
  ];

  it("keeps every hostile form of the opponent's name out of every part of the review while hidden", () => {
    for (const [name, said] of HOSTILE) {
      const detail = baseDetail();
      detail.opponent.display_name = name;
      const row = buildReportModel(detail, baseShare(), { theme: 'dark', hideOpponentName: true, review: savedReview({}, said) }).review!;
      const parts = [
        row.question,
        row.verdict,
        row.answer,
        row.limits,
        ...row.moments.flatMap((moment) => [moment.title, moment.whatHappened, moment.advice]),
        ...row.takeaways,
        ...row.dropped,
      ].filter((part): part is string => Boolean(part));
      expect(parts).toHaveLength(12);
      for (const text of parts) {
        expect(containsName(text, name), `${name}: ${text}`).toBe(false);
        expect(text.normalize('NFC').toLowerCase(), `${name}: ${text}`).not.toContain(name.normalize('NFC').toLowerCase());
      }
      // A plain answer too.
      const plain = buildReportModel(detail, baseShare(), {
        theme: 'light',
        hideOpponentName: true,
        review: savedReview({ status: 'plain', reply: null, text: `First. ${said}\n\nSecond, ${said}.` }, said),
      }).review!;
      for (const text of [...(plain.text ?? []), plain.question ?? '']) {
        expect(containsName(text, name), `${name}: ${text}`).toBe(false);
      }
    }
  });

  it('says "my opponent" where their name was, and keeps it when the name is shown', () => {
    const hidden = buildReportModel(baseDetail(), baseShare(), { ...light, hideOpponentName: true, review: savedReview({}, 'Quillfeather had it.') }).review!;
    expect(hidden.verdict).toBe('A clean race: the burn spell on turn 6 closed it before Garruk mattered. My opponent had it.');
    const shown = buildReportModel(baseDetail(), baseShare(), { ...light, review: savedReview({}, 'Quillfeather had it.') }).review!;
    expect(shown.verdict).toContain('Quillfeather had it.');
  });

  it("takes the player's own name out always, the switch on or off", () => {
    for (const hideOpponentName of [true, false]) {
      const m = buildReportModel(baseDetail(), baseShare(), { theme: 'light', hideOpponentName, review: savedReview({}, "Marisol's call.") });
      expect(JSON.stringify(m.review)).not.toMatch(/marisol/i);
      expect(m.review!.takeaways[0]).toBe("Burn the mana creature early. My call.");
    }
  });
});

describe('the deck curve line', () => {
  it('describes the player’s deck when the game has its cards and costs', () => {
    const detail = baseDetail();
    detail.deck_cards = izzetDeckCards();
    // 1: Opt, Spell Pierce, Probe, Elves (22); 2: Strike, Charm (8); 3: Finks; 5: Garruk. Lands 24 of 60, the sideboard out.
    expect(buildReportModel(detail, baseShare(), light).myCurve).toBe('Curve: 1 ×22 · 2 ×8 · 3 ×3 · 5 ×3 · average 1.72 · 24 lands of 60');
  });

  it('is left out without the deck’s cards or their costs', () => {
    expect(buildReportModel(baseDetail(), baseShare(), light).myCurve).toBeNull();
    const detail = baseDetail();
    detail.deck_cards = izzetDeckCards();
    detail.card_mana = undefined;
    expect(buildReportModel(detail, baseShare(), light).myCurve).toBeNull();
  });
});

describe('report colors', () => {
  it('carries the palette: standard when left out, colorblind when asked', () => {
    expect(buildReportModel(baseDetail(), baseShare(), light).palette).toBe('standard');
    expect(buildReportModel(baseDetail(), baseShare(), { ...light, palette: 'colorblind' }).palette).toBe('colorblind');
  });
});
