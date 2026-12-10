/**
 * What the report's pages say, read as text: react-pdf's primitives are
 * stood in for by plain elements, so the words each page draws can be
 * checked without decoding a PDF.
 */
import { createElement, type ReactNode } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-pdf/renderer', () => {
  type Props = { children?: ReactNode; render?: (page: { pageNumber: number; totalPages: number; subPageNumber: number }) => ReactNode };
  const box =
    (tag: string) =>
    ({ children, render: draw }: Props) =>
      createElement(tag, null, draw ? draw({ pageNumber: 1, totalPages: 3, subPageNumber: 1 }) : children);
  const nothing = () => null;
  return {
    Document: box('div'),
    Page: box('section'),
    View: box('div'),
    Text: box('span'),
    Link: box('a'),
    Svg: nothing,
    Image: nothing,
    Rect: nothing,
    Path: nothing,
    Circle: nothing,
    Line: nothing,
    Defs: nothing,
    LinearGradient: nothing,
    Stop: nothing,
    Font: { register: vi.fn(), registerHyphenationCallback: vi.fn() },
    pdf: vi.fn(),
  };
});

import { CoachReport } from './CoachReport';
import { coachReportModel, type CoachReportOptions } from './model';
import { brawlList, coachBo3Data, coachBothData, coachData, coachDeckData, coachLoss, interactionProfile } from './testData';

const options = (extra: Partial<CoachReportOptions> = {}): CoachReportOptions => ({
  theme: 'light',
  hideNames: true,
  include: { summary: true, losses: 'all', turnTables: false },
  fileBase: 'x',
  madeAt: new Date(2026, 11, 1),
  ...extra,
});

function pagesOf(model: ReturnType<typeof coachReportModel>) {
  const { container } = render(<CoachReport model={model} />);
  return [...container.querySelectorAll('section')].map((page) => page.textContent ?? '');
}

describe('deck report pages', () => {
  it('draws the tiles, the standouts and the matchups on page 1', () => {
    const [pageOne] = pagesOf(coachReportModel(coachData(), options()));
    for (const text of ['DECK REPORT', 'Gearwright Artifacts (X)', '27–19', '58.7% · 46 games', 'ON THE DRAW', '18–10', '2 · 1', '13.2']) {
      expect(pageOne).toContain(text);
    }
    expect(pageOne).toContain('Better on the draw. 64.3% on the draw against 50% on the play, over 28 and 18 games.');
    expect(pageOne).toContain('7–0 against Mono-White Auras, the most-faced deck.');
    expect(pageOne).toContain('0–2 against Dimir Doomsday and Temur Kona. Small samples.');
    expect(pageOne).toContain('Mono-Green Landfall');
    expect(pageOne).toContain('29 more decks, 29 games: 16–13');
    expect(pageOne).toContain('LATEST LOSSES (10 OF 19)');
    expect(pageOne).toContain('“Three burn spells in a row on the last turn. Opponent had it every time.”');
    expect(pageOne).toContain("Opponents' names hidden · Game dates are local time");
    expect(pageOne).toContain('Tapps Tracker · tappstracker.com · 1 / 3');
  });

  it('lists every loss on the losses page', () => {
    const data = coachData();
    const pages = pagesOf(coachReportModel(data, options()));
    expect(pages).toHaveLength(2);
    expect(pages[1]).toContain('Every loss');
    expect(pages[1]).toContain('19 losses · newest first');
    // Each loss once: its headline facts in order, its note under it.
    const opponents = data.loss_games.map((loss) => loss.opponent_deck ?? 'Rakdos');
    let from = 0;
    for (const name of opponents.slice(0, 6)) {
      const at = pages[1].indexOf(name, from);
      expect(at).toBeGreaterThanOrEqual(from);
      from = at;
    }
    expect(pages[1].match(/conceded|reached 0 life/g)).toHaveLength(data.loss_games.length);
    expect(pages[1]).toContain('“Doomsday into a win from nowhere.”');
  });

  it('keeps what the server hid hidden, and says so', () => {
    const data = coachData();
    data.loss_games[0] = coachLoss(0, { note: 'Opponent kept seven.', tags: ['Opponent'] });
    const pages = pagesOf(coachReportModel(data, options()));
    expect(pages.join(' ')).toContain('“Opponent kept seven.”');
    expect(pages.join(' ')).not.toContain('player not named ·');
    expect(pages[0]).toContain('player not named');
  });

  it('has no losses page without losses, and says when the period has none', () => {
    const pages = pagesOf(coachReportModel(coachData({ losses: 0, loss_games: [] }), options()));
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain('No losses in this period.');
  });

  it('marks the saved AI Coach answers AI, on page 1 and on their own page', () => {
    const data = coachData({
      reviews: [
        {
          game_id: 'game-1',
          started_at: '2026-11-22T20:11:00',
          opponent_deck: 'Rakdos Aggro',
          colors: 'BR',
          provider: 'openai',
          provider_label: 'OpenAI',
          model: 'gpt-6-luna',
          created_at: '2026-12-01T21:40:00',
          status: 'structured',
          question: null,
          verdict: 'You lost the race on turn 6.',
          answer: null,
          moments: [{ turn: 6, title: 'The race', what_happened: 'They attacked for 5.', assessment: 'mistake', advice: null }],
          takeaways: ['Block earlier.'],
          text: null,
        },
      ],
    });
    const include = { summary: true, losses: 'all' as const, turnTables: false, reviews: true };
    const pages = pagesOf(coachReportModel(data, options({ include })));
    expect(pages).toHaveLength(3);
    expect(pages[0]).toContain('AI22 Nov · vs Rakdos Aggro');
    expect(pages[0]).toContain('An AI opinion from the game log, gpt-6-luna, 1 Dec 2026');
    expect(pages[0]).toContain('You lost the race on turn 6.');
    expect(pages[2]).toContain('AI Coach');
    expect(pages[2]).toContain('An opinion written from the game log, not a ruling');
    // The game report's drawing of a review (share/pdf/reviewParts): turn chip, title, tag, takeaways.
    expect(pages[2]).toContain('T61.  The raceMISTAKEThey attacked for 5.');
    expect(pages[2]).toContain('TAKE AWAY1Block earlier.');
  });

  it("prints the deck's losses review, marked AI, when it is the only AI Coach answer", () => {
    const data = coachData({ losses_review: {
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
      } });
    const include = { summary: true, losses: 'all' as const, turnTables: false, reviews: true };
    const pages = pagesOf(coachReportModel(data, options({ include })));
    expect(pages).toHaveLength(3);
    expect(pages[0]).toContain('AIYour 2 newest losses of 19, read together');
    expect(pages[0]).toContain('Control decks outlast you.');
    expect(pages[2]).toContain('An AI opinion from game summaries, gpt-6-luna, 1 Dec 2026');
    expect(pages[2]).toContain('the losses review from a short summary of each loss');
    expect(pages[2]).toContain('A BFull life, no way through  MATCHUP');
    expect(pages[2]).toContain('1. Watch game A in the replay.');
    expect(pages[2]).toContain('A  23 Nov · vs Selesnya Counters · turn 8');
  });

  it('draws the wins in their own words, with no loss among them', () => {
    const include = { summary: true, losses: 'all' as const, turnTables: false, results: 'wins' as const };
    const pages = pagesOf(coachReportModel(coachBothData(), options({ include })));
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain('WINS WITH YOUR NOTES');
    expect(pages[0]).toContain('“Held up removal and curved out.”');
    expect(pages[0]).toContain('LATEST WINS');
    expect(pages[0]).not.toMatch(/LATEST LOSSES|Losses with your notes|W\/L/i);
    expect(pages[1]).toContain('Every win');
    expect(pages[1]).toContain('6 wins · newest first');
    expect(pages[1]).toContain('opp. conceded');
    expect(pages[1]).toContain('opp. reached 0 life');
    // No loss among them: no game you conceded or lost on life.
    expect(pages[1]).not.toMatch(/\b(?<!opp\. )(conceded|reached 0 life)/);
  });

  it('draws wins and losses as one list with a W / L mark on each row', () => {
    const include = { summary: true, losses: 'all' as const, turnTables: false, results: 'both' as const };
    const pages = pagesOf(coachReportModel(coachBothData(), options({ include })));
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain('LATEST GAMES (10 OF 25)');
    expect(pages[0]).toContain('GAMES WITH YOUR NOTES');
    expect(pages[0]).toContain('22 Nov · Lost vs Rakdos Aggro');
    expect(pages[1]).toContain('Every win and loss');
    expect(pages[1]).toContain('25 games · newest first');
    expect(pages[1]).toContain('W/LDate');
    // Each row starts with its mark, newest first: the newest win, then the newest loss.
    expect(pages[1]).toMatch(/W23 Nov.*L23 Nov.*L22 Nov.*W21 Nov/s);
    expect(pages[1].match(/[WL]\d{1,2} (Oct|Nov)/g)).toHaveLength(25);
  });

  it('keeps the losses report as it was without a W / L column', () => {
    const pages = pagesOf(coachReportModel(coachBothData(), options()));
    expect(pages[1]).toContain('Every loss');
    expect(pages[1]).not.toContain('W/L');
  });

  it('groups a best-of-three match under one line on the list, and tags its games on page 1', () => {
    const pages = pagesOf(coachReportModel(coachBo3Data(), options()));
    expect(pages).toHaveLength(2);
    // Page 1: one row a game, a Bo3 game tagged.
    expect(pages[0]).toContain('G3Izzet Spellslinger');
    expect(pages[0]).toContain('22 Nov · vs Izzet Spellslinger · game 3 of a Bo3');
    // The list: the match line, then its listed games marked G1 / G3 where the date was.
    expect(pages[1]).toContain('22 NovIzzet SpellslingerMatch lost 1–2  ·  2 of 3 games listed');
    expect(pages[1]).toMatch(/2 of 3 games listedG1–.*G3–/s);
    expect(pages[1]).toContain('Game score 0–1');
    expect(pages[1]).toContain('Match won 2–1  ·  1 of 3 games listed');
    expect(pages[1]).toContain('25 losses · newest first');
    expect(pages[1]).toContain("A best-of-three match's listed games sit under its line");
  });

  it('marks each game of a match won or lost with wins and losses listed', () => {
    const include = { summary: false, losses: 'all' as const, turnTables: false, results: 'both' as const };
    const list = pagesOf(coachReportModel(coachBo3Data(), options({ include }))).join('\n');
    expect(list).toMatch(/Match lost 1–2LG1.*WG2.*LG3/s);
    expect(list).toContain('Match lost · game score 1–0, ended early');
    expect(list).toContain('Match won 2–1WG1');
  });

  it('says nothing of matches on a list with none', () => {
    const pages = pagesOf(coachReportModel(coachData(), options()));
    expect(pages[1]).not.toContain('best-of-three');
    expect(pages[1]).not.toMatch(/\bG[123]\b/);
  });

  it('words each game’s Draw Status in the Draws column, one a game', () => {
    const pages = pagesOf(coachReportModel(coachData(), options()));
    // game-2 flooded with a land streak: Flood alone. game-5 Screw, game-7 a land streak alone.
    expect(pages[1]).toContain('Flood');
    expect(pages[1]).toContain('Screw');
    expect(pages[1]).toContain('Land streak');
    expect(pages[1]).not.toMatch(/Flood, |Streak/);
    expect(pages[1]).toContain('Land streak is a run of land draws long enough to be unlikely.');
  });

  it('draws the deck list and Combat & Resources after page 1', () => {
    const include = { summary: true, losses: 'all' as const, turnTables: false, deckList: true, combat: true };
    const pages = pagesOf(coachReportModel(coachDeckData(), options({ include })));
    expect(pages).toHaveLength(4);
    expect(pages[0]).toContain('Pages 2–3: the deck list and Combat & Resources. Page 4: all 19 losses.');
    const deck = pages[1];
    for (const text of ['Deck list', 'Gearwright Artifacts (X)', '60 cards · 23 lands · 15 in the sideboard', 'MANA CURVE', 'Average cost 3.16', 'Colors your spells ask for', '74%', '26%', '20Creatures', '23Lands']) {
      expect(deck).toContain(text);
    }
    // Under their types, by mana value; the sideboard under its own heading.
    expect(deck.indexOf('CREATURES')).toBeLessThan(deck.indexOf('4Ornithopter'));
    expect(deck.indexOf('4Ornithopter')).toBeLessThan(deck.indexOf('4Tolarian Terror'));
    expect(deck.indexOf('LANDS')).toBeGreaterThan(deck.indexOf('ENCHANTMENTS'));
    expect(deck).toContain('Sideboard15 cards');
    expect(deck).toContain('3Spell Pierce');
    const combat = pages[2];
    expect(combat).toContain('Combat & Resources');
    expect(combat).toContain('Per-game averages over 46 games · You / Opponent');
    expect(combat).toContain('Removal played');
    expect(combat).toContain('1.75(2.31 drawn)1.75');
    expect(combat).toContain('Damage to creatures& planeswalkers');
    expect(combat).toContain('Land Replacement Rate——');
    expect(combat).not.toContain('Old count');
    expect(pages[3]).toContain('Every loss');
  });

  it('puts a Brawl commander first and the old damage count’s line under Combat & Resources', () => {
    const include = { summary: true, losses: 'none' as const, turnTables: false, deckList: true, combat: true };
    const pages = pagesOf(coachReportModel(coachDeckData(brawlList(), { interaction: interactionProfile('old') }), options({ include })));
    expect(pages[1]).toContain('100 cards · 38 lands');
    expect(pages[1].indexOf('COMMANDER')).toBeLessThan(pages[1].indexOf('CREATURES'));
    expect(pages[1]).toContain('1Tatyova, Benthic Druid');
    const combat = pages[pages.length - 1];
    expect(combat).toContain('Old count Damage figures average 31 games counted the old way.');
    expect(combat).not.toContain('Life paid');
  });
});
