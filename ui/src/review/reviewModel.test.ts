import { describe, expect, it } from 'vitest';
import { parseReviewRoute, reviewRouteHash } from '../routes';
import { OPTIONS, loss, reviewData, win, winData } from './reviewFixture';
import {
  agreeCards,
  beforeText,
  caughtUp,
  cleanOwnLabel,
  deltaOf,
  endingText,
  fold,
  hasFact,
  matchesFilter,
  landBar,
  landVerdict,
  lastReviewText,
  lossesSaw,
  defaultTab,
  gamesWord,
  stripSummary,
  tabsFor,
  winSideText,
  winSidesBeforeText,
  winTrackerRows,
  winsSaw,
  worthTexts,
  longerPeriod,
  lossState,
  mulliganText,
  nothingPicked,
  offeredChips,
  ownReasonSuggestions,
  quickToFold,
  repeatsDescription,
  shortFormat,
  shownWeeks,
  sideText,
  sidesBeforeText,
  stripDensity,
  tabCounts,
  tabForFilter,
  tabList,
  builtinLabel,
  toggledReasons,
  trackerRows,
  weekTitles,
  whenText,
  withChanges,
} from './reviewModel';

describe('the address', () => {
  it('leaves the default 30 days out and opens cold from deck, format and period', () => {
    expect(reviewRouteHash()).toBe('#/review');
    expect(reviewRouteHash({ days: 30 })).toBe('#/review');
    expect(reviewRouteHash({ deck: 'Golgari Midrange', format: 'Ladder', days: 7 })).toBe(
      '#/review?deck=Golgari+Midrange&format=Ladder&days=7',
    );
    expect(reviewRouteHash({ days: null })).toBe('#/review?days=all');
    expect(parseReviewRoute('#/review')).toEqual({ days: 30 });
    expect(parseReviewRoute('#/review?days=all&deck=Izzet+Tempo')).toEqual({ days: null, deck: 'Izzet Tempo' });
    // Only the switch's periods: anything else is the default.
    expect(parseReviewRoute('#/review?days=12')).toEqual({ days: 30 });
    expect(parseReviewRoute('#/reviewed')).toBeNull();
    const route = { deck: 'Izzet Tempo', format: 'Ladder', days: 90 };
    expect(parseReviewRoute(reviewRouteHash(route))).toEqual(route);
  });
});

describe('periods and words', () => {
  it('names the period and the one before it', () => {
    expect(longerPeriod(7)?.days).toBe(30);
    expect(longerPeriod(90)?.days).toBeNull();
    expect(longerPeriod(null)).toBeNull();
    const period = reviewData([]).period;
    expect(beforeText(period)).toBe('the 7 days before');
    expect(repeatsDescription(period)).toBe('The last 7 days, against the 7 days before. Pick a row to see its losses.');
    expect(repeatsDescription({ days: null, before: null, label: 'all time' })).toBe('All time. Pick a row to see its losses.');
  });

  it('writes dates, formats, endings and mulligans plainly', () => {
    expect(whenText('2026-11-30T21:44:00')).toBe('Mon, Nov 30 · 9:44 PM');
    expect(whenText('2026-11-30T00:05:00')).toBe('Mon, Nov 30 · 12:05 AM');
    expect(shortFormat('Standard Best-of-1 (Ranked)')).toBe('Standard Bo1 (Ranked)');
    expect(endingText({ outcome_reason: 'You conceded', total_turns: 6 })).toBe('Conceded on turn 6');
    expect(endingText({ outcome_reason: 'You reached 0 life', total_turns: 14 })).toBe('Reached 0 life on turn 14');
    expect(endingText({ outcome_reason: 'You conceded', total_turns: 0 })).toBe('Conceded before turn 1');
    expect(endingText({ outcome_reason: '', total_turns: 9 })).toBe('Lost on turn 9');
    expect(endingText({ outcome_reason: '', total_turns: 9 }, true)).toBe('Won on turn 9');
    expect(endingText({ outcome_reason: '', total_turns: null })).toBe('Lost');
    expect(mulliganText(0)).toBeNull();
    expect(mulliganText(1)).toBe('Mulligan');
    expect(mulliganText(2)).toBe('Mulligan to 5');
  });

  it('says when the last review was', () => {
    const today = new Date(2026, 11, 2, 12);
    expect(lastReviewText(null, today)).toBe('no reviews yet');
    expect(lastReviewText('2026-12-02T08:00:00', today)).toBe('last review today');
    expect(lastReviewText('2026-11-18T00:49:53', today)).toBe('last review Nov 18');
  });

  it('follows the Draw Status order for the land verdict, and draws the lands bar', () => {
    expect(landVerdict(['land_streak', 'flood'])).toBe('flood');
    expect(landVerdict(['screw', 'land_streak'])).toBe('screw');
    expect(landVerdict(['land_streak'])).toBe('land_streak');
    expect(landVerdict([])).toBeNull();
    expect(landBar({ lands_seen: 4, total_cards_seen: 8, expected_lands_seen: 3.2 })).toEqual({
      seen: 4,
      total: 8,
      expected: 3.2,
      seenPct: 50,
      expectedPct: 40,
    });
    expect(landBar({ lands_seen: null, total_cards_seen: 8, expected_lands_seen: 3 })).toBeNull();
  });
});

describe('reasons', () => {
  it('folds labels as review_store.fold does', () => {
    expect(fold('Mana-Screw')).toBe('manascrew');
    expect(fold(' MANA screw ')).toBe('manascrew');
    expect(cleanOwnLabel('  Lost   to  the roper ')).toEqual({ label: 'Lost to the roper' });
    expect(cleanOwnLabel('!!!')).toEqual({ error: 'A reason needs a letter or a digit.' });
    expect(cleanOwnLabel('x'.repeat(31))).toEqual({ error: 'A reason can be at most 30 characters.' });
  });

  it('offers every reason not hidden, Sideboarding on Bo3 only, and keeps a picked hidden one', () => {
    const bo1 = offeredChips(OPTIONS, { best_of: 1, reasons: [], suggested: ['Flood'] });
    expect(bo1.map((chip) => chip.label)).toEqual([
      'Misplay',
      'Missed lethal',
      'Bad keep',
      'Mana screw',
      'Flood',
      'Bad matchup',
      'Unlucky',
      'Tilted',
      'Shuffler',
    ]);
    expect(bo1.find((chip) => chip.label === 'Flood')).toMatchObject({ suggested: true, picked: false });
    const bo3 = offeredChips(OPTIONS, { best_of: 3, reasons: ['roper', 'Flood'], suggested: ['Flood'] });
    expect(bo3.map((chip) => chip.label)).toContain('Sideboarding');
    expect(bo3.find((chip) => chip.label === 'Roper')).toMatchObject({ picked: true });
    // A picked suggestion is just picked.
    expect(bo3.find((chip) => chip.label === 'Flood')).toMatchObject({ picked: true, suggested: false });
    // A label the list lost stays on its game.
    expect(offeredChips(OPTIONS, { best_of: 1, reasons: ['Gone'] }).at(-1)).toMatchObject({ label: 'Gone', picked: true });
  });

  it('keeps picked reasons in the list order', () => {
    expect(toggledReasons(['Tilted'], 'Misplay', true, OPTIONS)).toEqual(['Misplay', 'Tilted']);
    expect(toggledReasons(['Misplay', 'Tilted'], 'misplay', false, OPTIONS)).toEqual(['Tilted']);
  });

  it('offers an existing reason before a new one', () => {
    const found = ownReasonSuggestions('screw', OPTIONS);
    expect(found.map((item) => [item.kind, item.label])).toEqual([
      ['reason', 'Mana screw'],
      ['new', 'screw'],
    ]);
    // Typing a reason exactly offers no new one; one switched off on this side says so.
    const roper = ownReasonSuggestions('Roper', OPTIONS);
    expect(roper).toEqual([
      { kind: 'reason', label: 'Roper', hidden: true, detail: 'one of your reasons, switched off here' },
    ]);
    const hiddenBuiltIn = ownReasonSuggestions('tilt', [{ label: 'Tilted', own: false, hidden: true, bo3_only: false }]);
    expect(hiddenBuiltIn[0]).toMatchObject({ label: 'Tilted', detail: 'on the list, switched off here' });
    // A reason the game already has is neither offered nor made again.
    expect(ownReasonSuggestions('misplay', OPTIONS, ['Misplay'])).toEqual([]);
    expect(ownReasonSuggestions('  ', OPTIONS)).toEqual([]);
  });
});

describe('state after a write', () => {
  it('works out the state in review.py order', () => {
    const base = { reasons: [], nothing_to_learn: false, note: '', tags: [], quick: false };
    expect(lossState({ ...base, reasons: ['Misplay'], nothing_to_learn: true })).toBe('reason');
    expect(lossState({ ...base, nothing_to_learn: true, note: 'x' })).toBe('nothing');
    expect(lossState({ ...base, tags: ['tilt'], quick: true })).toBe('note');
    expect(lossState({ ...base, quick: true })).toBe('quick');
    expect(lossState(base)).toBe('to_review');
  });

  it('moves the counts, the strip and the oldest unreviewed with the change', () => {
    const data = reviewData([loss('a'), loss('b', { started_at: '2026-11-28T10:00:00' }), loss('q', { quick: true, state: 'quick', started_at: '2026-11-27T10:00:00' })]);
    expect(data.to_review).toBe(3);
    const after = withChanges(data, { b: { reasons: ['Misplay'] }, q: { nothing_to_learn: true } });
    expect(after.to_review).toBe(1);
    expect(after.reviewed).toBe(2);
    expect(after.quick_to_review).toBe(0);
    expect(after.with_reason).toBe(1);
    expect(after.nothing_to_learn).toBe(1);
    expect(after.oldest_unreviewed?.game_id).toBe('a');
    expect(after.strip.map((mark) => mark.state)).toEqual(['nothing', 'reason', 'to_review']);
    expect(withChanges(data, {})).toBe(data);
    expect(caughtUp(withChanges(data, { a: { note: 'held removal' }, b: { reasons: ['Flood'] }, q: { nothing_to_learn: true } }))).toBe(true);
    expect(caughtUp(reviewData([]))).toBe(false);
  });
});

describe('the list', () => {
  const losses = [
    loss('a', { reasons: ['Misplay'], reviewed: true, state: 'reason', after_two_losses: true }),
    loss('b'),
    loss('q', { quick: true, state: 'quick', total_turns: 1 }),
    loss('f', { flags: ['flood', 'land_streak'], mulligans: 2, opponent_deck: 'Mono-Red Aggro', total_turns: 5 }),
  ];

  it('lists To review without quick concessions, and keeps what was just reviewed', () => {
    expect(tabList(losses, 'to_review').map((item) => item.game_id)).toEqual(['b', 'f']);
    expect(tabList(losses, 'to_review', { kept: new Set(['a']) }).map((item) => item.game_id)).toEqual(['a', 'b', 'f']);
    expect(tabList(losses, 'reviewed').map((item) => item.game_id)).toEqual(['a']);
    expect(tabList(losses, 'all', { oldestFirst: true }).map((item) => item.game_id)).toEqual(['f', 'q', 'b', 'a']);
    expect(quickToFold(losses).map((item) => item.game_id)).toEqual(['q']);
    expect(tabCounts(losses)).toEqual({ to_review: 3, worth: 0, reviewed: 1, all: 4 });
  });

  it('filters by a reason on Reviewed and by a tracker fact on All losses', () => {
    const reason = { kind: 'reason' as const, label: 'misplay' };
    expect(tabForFilter(reason)).toBe('reviewed');
    expect(tabList(losses, 'reviewed', { filter: reason }).map((item) => item.game_id)).toEqual(['a']);
    const by = (key: string, deck?: string) =>
      tabList(losses, 'all', { filter: { kind: 'fact', key: key as 'flood', label: key, deck } }).map((item) => item.game_id);
    expect(tabForFilter({ kind: 'fact', key: 'flood', label: 'Flood' })).toBe('all');
    expect(by('flood')).toEqual(['f']);
    expect(by('land_streak')).toEqual([]);
    expect(by('after_mulligan')).toEqual(['f']);
    expect(by('after_two_losses')).toEqual(['a']);
    expect(by('conceded_by_turn_6')).toEqual(['q', 'f']);
    expect(by('lost_to_most', 'Mono-Red Aggro')).toEqual(['f']);
  });

  it('draws the strip tighter as losses add up', () => {
    expect(stripDensity(73)).toBe('normal');
    expect(stripDensity(200)).toBe('dense');
    expect(stripDensity(700)).toBe('solid');
  });
});

describe('What repeats', () => {
  it('words the change against the period before', () => {
    expect(deltaOf(5, 2)).toEqual({ text: '3 more', tone: 'up' });
    expect(deltaOf(2, 4)).toEqual({ text: '2 fewer', tone: 'down' });
    expect(deltaOf(3, 3)).toEqual({ text: 'same', tone: 'same' });
    expect(deltaOf(3, null)).toEqual({ text: '', tone: 'none' });
    expect(weekTitles([{ first: '2026-11-26', last: '2026-12-02' }], [4])).toEqual(['Nov 26 to Dec 2: 4']);
    const many = Array.from({ length: 30 }, (_, index) => ({ first: `w${index}`, last: `w${index}` }));
    const shown = shownWeeks(many, many.map((_, index) => index));
    expect(shown.counts).toEqual([18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
    expect(shown.weeks[0].first).toBe('w18');
  });

  it('leaves out a tracker row at 0 now and 0 before', () => {
    const data = reviewData([]);
    const saw = lossesSaw(data)!;
    expect(trackerRows(saw).map((row) => row.key)).toEqual(['after_two_losses', 'after_mulligan', 'mana_screw', 'flood']);
    expect(trackerRows(saw).find((row) => row.key === 'after_mulligan')?.sub).toBe('none to five or fewer');
  });

  it('words the play and draw loss rates and the period before', () => {
    const data = reviewData([]);
    const saw = lossesSaw(data)!;
    expect(sideText(saw.play)).toEqual({ rate: '86%', detail: 'lost · 6 of 7' });
    expect(sideText({ games: 0, losses: 0, loss_rate: null })).toBeNull();
    expect(sidesBeforeText(saw, data.period)).toBe('The 7 days before: lost 67% on the play, no games on the draw.');
    expect(sidesBeforeText(saw, { days: null, before: null })).toBeNull();
  });

  it('shows the empty state until a reason counts in this period', () => {
    expect(nothingPicked({ you_said: [] })).toBe(true);
    expect(nothingPicked({ you_said: [{ label: 'Misplay', own: false, hidden: false, count: 0, before: 2, by_week: [0] }] })).toBe(true);
    expect(nothingPicked({ you_said: [{ label: 'Misplay', own: false, hidden: false, count: 1, before: 0, by_week: [1] }] })).toBe(false);
  });

  it('sets your Tilted and Unlucky against what the tracker saw', () => {
    const cards = agreeCards([
      loss('a', { reasons: ['Tilted'], after_two_losses: true }),
      loss('b', { reasons: ['Tilted'] }),
      loss('c', { after_two_losses: true }),
      loss('d', { reasons: ['Unlucky'], flags: ['screw'] }),
      loss('e', { reasons: ['Unlucky'] }),
    ]);
    expect(cards.map((card) => card.text)).toEqual([
      '1 of your 2 Tilted losses came after two losses in a row. 1 more streak loss has another reason.',
      'The tracker flagged 1 of the 2 you put down to luck. In the other 1, lands looked normal.',
    ]);
    expect(cards[1].link?.filter).toEqual({
      kind: 'fact',
      key: 'unlucky_lands_normal',
      label: 'Unlucky, lands looked normal',
      reason: 'Unlucky',
    });
    expect(agreeCards([loss('x')])).toEqual([]);
  });

  it('follows a built-in reason the player renamed', () => {
    const options = [
      { label: 'Rage quit', own: false, hidden: false, bo3_only: false, builtin: 'Tilted' },
      { label: 'Bad beats', own: false, hidden: false, bo3_only: false, builtin: 'Unlucky' },
      { label: 'Tilted', own: true, hidden: false, bo3_only: false },
    ];
    expect(builtinLabel(options, 'Tilted')).toBe('Rage quit');
    expect(builtinLabel(OPTIONS, 'Tilted')).toBe('Tilted');
    expect(builtinLabel([], 'Unlucky')).toBe('Unlucky');
    const cards = agreeCards(
      [
        loss('a', { reasons: ['Rage quit'], after_two_losses: true }),
        loss('b', { reasons: ['Bad beats'] }),
      ],
      options,
    );
    expect(cards.map((card) => card.said.label)).toEqual(['You said Rage quit', 'You said Bad beats']);
    const filter = cards[1].link?.filter;
    expect(filter).toMatchObject({ label: 'Bad beats, lands looked normal', reason: 'Bad beats' });
    expect(filter && matchesFilter(loss('b', { reasons: ['Bad beats'] }), filter)).toBe(true);
  });
});

describe('the wins', () => {
  const wins = [
    win('w1', { worth_a_look: ['low_life'], player_life: 3 }),
    win('w2', { worth_a_look: ['mulligan', 'toughest_matchup'], mulligans: 1 }),
    win('w3'),
    win('w4', { worth_a_look: ['low_life'], player_life: 2, reasons: ['Played well'], state: 'reason', reviewed: true }),
    win('q1', { quick: true, state: 'quick', total_turns: 1 }),
  ];

  it('puts the side in the address, left out for the losses', () => {
    expect(reviewRouteHash({ days: 30, wins: true })).toBe('#/review?result=wins');
    expect(reviewRouteHash({ deck: 'Izzet Tempo', days: 7, wins: true })).toBe('#/review?result=wins&deck=Izzet+Tempo&days=7');
    expect(reviewRouteHash({ days: 30, wins: false })).toBe('#/review');
    expect(parseReviewRoute('#/review?result=wins&days=all')).toEqual({ days: null, wins: true });
    expect(parseReviewRoute('#/review?result=losses')).toEqual({ days: 30 });
  });

  it('lists Worth a look: unreviewed flagged wins, quick wins aside, with what was just reviewed kept', () => {
    expect(tabList(wins, 'worth').map((item) => item.game_id)).toEqual(['w1', 'w2']);
    expect(tabList(wins, 'worth', { kept: new Set(['w4']) }).map((item) => item.game_id)).toEqual(['w1', 'w2', 'w4']);
    expect(tabCounts(wins)).toEqual({ to_review: 4, worth: 2, reviewed: 1, all: 5 });
    expect(quickToFold(wins).map((item) => item.game_id)).toEqual(['q1']);
  });

  it('opens Worth a look when it has any, else All wins; the losses on To review', () => {
    expect(defaultTab(winData(wins))).toBe('worth');
    expect(defaultTab(winData([win('w3')]))).toBe('all');
    expect(defaultTab(reviewData([loss('a')]))).toBe('to_review');
    expect(tabsFor(true).map((tab) => tab.label)).toEqual(['Worth a look', 'Reviewed', 'All wins']);
    expect(tabsFor(false).map((tab) => tab.label)).toEqual(['To review', 'Reviewed', 'All losses']);
  });

  it('words a win’s flags plainly', () => {
    expect(worthTexts(wins[1]).map((flag) => flag.text)).toEqual(['After a mulligan', 'Against your toughest matchup']);
    expect(worthTexts(wins[0]).map((flag) => flag.text)).toEqual(['Won at 3 life']);
    expect(worthTexts(loss('a'))).toEqual([]);
    expect(worthTexts(win('m', { worth_a_look: ['mulligan'], mulligans: 2 })).map((flag) => flag.text)).toEqual(['After a mulligan to 5']);
  });

  it('counts the wins’ tracker facts as review.py does', () => {
    const by = (key: string, deck?: string) =>
      tabList(
        [
          win('c', { outcome_reason: 'Opponent conceded', total_turns: 5 }),
          win('l', { player_life: 5 }),
          win('m', { mulligans: 2, opponent_deck: 'Mono-Red Aggro' }),
        ],
        'all',
        { filter: { kind: 'fact', key: key as 'beat_most', label: key, deck } },
      ).map((item) => item.game_id);
    expect(by('opponent_conceded_by_turn_6')).toEqual(['c']);
    expect(by('won_at_low_life')).toEqual(['l']);
    expect(by('after_mulligan')).toEqual(['m']);
    expect(by('beat_most', 'Mono-Red Aggro')).toEqual(['m']);
  });

  it('builds the wins’ tracker rows, win rates and words', () => {
    const data = winData(wins);
    const saw = winsSaw(data)!;
    expect(lossesSaw(data)).toBeNull();
    expect(winTrackerRows(saw).map((row) => row.label)).toEqual(['Opponent conceded by turn 6', 'After a mulligan', 'Won at 5 life or less']);
    expect(winSideText(saw.play)).toEqual({ rate: '63%', detail: 'won · 5 of 8' });
    expect(winSidesBeforeText(saw, data.period)).toBe('The 7 days before: won 50% on the play, no games on the draw.');
    expect(stripSummary(data)).toBe('5 wins, oldest first: 1 reviewed, 4 not reviewed.');
    expect(repeatsDescription(data.period, true)).toBe('The last 7 days, against the 7 days before. Pick a row to see its wins.');
    expect(gamesWord(1, true)).toBe('1 win');
  });

  it('keeps Worth a look’s count after a write', () => {
    const data = winData(wins);
    expect(data.worth_a_look_count).toBe(2);
    expect(withChanges(data, { w1: { reasons: ['Great win'] } }).worth_a_look_count).toBe(1);
    // The losses' payload never gains the field.
    expect('worth_a_look_count' in withChanges(reviewData([loss('a')]), { a: { reasons: ['Tilted'] } })).toBe(false);
  });
});

describe('Brawl commanders', () => {
  const brawl = (id: string, theirs: string[], extra = {}) =>
    loss(id, { format_label: 'Brawl', opponent_deck: null, commanders: ['Light-Paws, Emperor\'s Voice'], opponent_commanders: theirs, ...extra });

  it('counts Lost to most by commander when it says so, partners in either order', () => {
    const partners = brawl('p', ['Tymna the Weaver', 'Thrasios, Triton Hero']);
    expect(hasFact(partners, 'lost_to_most', 'Thrasios, Triton Hero / Tymna the Weaver', true)).toBe(true);
    expect(hasFact(partners, 'lost_to_most', 'Tymna the Weaver', true)).toBe(false);
    expect(matchesFilter(partners, { kind: 'fact', key: 'lost_to_most', label: 'Lost to Tymna', deck: 'Tymna the Weaver / Thrasios, Triton Hero', commander: true })).toBe(true);
    // A commander's game never counts under a deck of the same name, and an unseen commander under none.
    const named = brawl('n', ['Atraxa, Praetors\' Voice'], { opponent_deck: 'Abzan Counters' });
    expect(hasFact(named, 'lost_to_most', 'Abzan Counters')).toBe(false);
    expect(hasFact(brawl('u', []), 'lost_to_most', 'Atraxa, Praetors\' Voice', true)).toBe(false);
    // A deck game is as it was.
    expect(hasFact(loss('d'), 'lost_to_most', 'Azorius Lifegain')).toBe(true);
    expect(hasFact(loss('d'), 'beat_most', 'Azorius Lifegain', true)).toBe(false);
  });

  it('words a win against the commander you lose to most', () => {
    expect(worthTexts(brawl('w', ['Atraxa, Praetors\' Voice'], { worth_a_look: ['toughest_matchup'] }))).toEqual([
      { key: 'toughest_matchup', text: 'Against the commander you lose to most' },
    ]);
    expect(worthTexts(brawl('w', [], { worth_a_look: ['toughest_matchup'] }))[0].text).toBe('Against your toughest matchup');
  });
});
