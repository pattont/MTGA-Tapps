import { describe, expect, it } from 'vitest';
import type { GameDetail } from '../api';
import { shareFileBase } from './fileName';
import { formatInfo, mentionsName, shareGameFromDetail, type ShareGame } from './shareGame';
import {
  SUGGESTION_TAGS,
  YOUTUBE_TITLE_LIMIT,
  applicableSuggestions,
  shareSummary,
  shareableNote,
  suggestions,
  youtubeDescription,
  youtubeTitle,
} from './templates';

// Invented players: never real names.
const OPPONENT = 'Quillfeather';
const ME = 'Brightmoor';

const BASE: ShareGame = {
  gameId: 'g1',
  outcome: 'win',
  outcomeReason: 'Opponent conceded',
  formatLabel: 'Standard Best-of-1 (Ranked)',
  turns: 14,
  durationSeconds: 275,
  startedAt: '2026-10-27T23:52:40',
  wentFirst: false,
  mulligans: 1,
  yourDeck: 'Kanister Artifacts (X)',
  theirDeck: 'Temur Battlecrier',
  opponentName: OPPONENT,
  playerName: ME,
  yourLife: 1,
  theirLife: 9,
  yourLowestLife: 1,
  note: '',
  hasReplay: true,
  matchGame: null,
};

const game = (changes: Partial<ShareGame>): ShareGame => ({ ...BASE, ...changes });

/** One game for every template and every kind of ending, with both names everywhere they could leak. */
const GAMES: Record<string, ShareGame> = {
  atOneLife: BASE,
  note: game({ note: `${OPPONENT} played around everything; ${ME.toLowerCase()} missed lethal on turn 9 <again>.` }),
  closeCall: game({ yourLife: 3, yourLowestLife: 3 }),
  comeback: game({ yourLife: 12, yourLowestLife: 2 }),
  overkill: game({ yourLife: 15, yourLowestLife: 15, theirLife: -50, outcomeReason: 'Opponent reached 0 life', turns: 15, wentFirst: true, mulligans: 0 }),
  onTime: game({ yourLife: 26, theirLife: 1, outcomeReason: 'Opponent timed out', turns: 9 }),
  poisoned: game({ outcome: 'loss', outcomeReason: 'You got poisoned (10 counters)', yourLife: 6, theirLife: 17, turns: 11 }),
  soClose: game({ outcome: 'loss', outcomeReason: 'You reached 0 life', yourLife: -1, theirLife: 1, turns: 16, durationSeconds: 390 }),
  fast: game({ turns: 5, durationSeconds: 65, yourLife: 20, theirLife: 20, yourLowestLife: 20, wentFirst: true, mulligans: 0 }),
  longWin: game({ turns: 20, durationSeconds: 1072, yourLife: 26, theirLife: -2, yourLowestLife: 19, outcomeReason: 'Opponent reached 0 life' }),
  longLoss: game({ outcome: 'loss', outcomeReason: 'You conceded/left the game', turns: 18, durationSeconds: 700, yourLife: 14, theirLife: 39 }),
  decked: game({ outcome: 'loss', outcomeReason: 'You lost to DrawFromEmptyLib', yourLife: 8, theirLife: 12 }),
  leftWin: game({ outcomeReason: 'Opponent conceded/disconnected', yourLife: 18, theirLife: 4, yourLowestLife: 18 }),
  draw: game({ outcome: 'draw', outcomeReason: null, yourLife: 0, theirLife: 0 }),
  unknown: game({ outcome: 'unknown', outcomeReason: null, turns: null, durationSeconds: null, wentFirst: null, mulligans: null, yourLife: null, theirLife: null, yourLowestLife: null }),
  casualBo3: game({ formatLabel: 'Standard Best-of-3 (Unranked)', yourLife: 7, yourLowestLife: 7, matchGame: 'Game 2 of 3' }),
  sealed: game({ formatLabel: 'Sealed - TRK', yourDeck: 'Sealed Deck', theirDeck: 'Selesnya', yourLife: 20, theirLife: -5, yourLowestLife: 20, turns: 17 }),
  brawl: game({ formatLabel: 'Brawl', yourDeck: 'Bella Tokens', theirDeck: null, yourLife: 25, theirLife: 0, yourLowestLife: 18 }),
  rankedBrawl: game({ formatLabel: 'Brawl (Ranked)', yourDeck: null, theirDeck: 'Mono-Red' }),
  nameless: game({ opponentName: null, playerName: null }),
  noReplay: game({ hasReplay: false, outcome: 'loss', outcomeReason: 'You conceded', yourLife: 20, theirLife: 20 }),
};

function everything(g: ShareGame, hideName: boolean): string[] {
  return [
    ...applicableSuggestions(g, hideName).map((s) => s.text),
    youtubeTitle(g, hideName),
    youtubeDescription(g, hideName),
    shareFileBase(g.yourDeck, g.theirDeck, g.startedAt),
  ];
}

describe('share text privacy', () => {
  it('reaches every template across the test games', () => {
    const seen = new Set(Object.values(GAMES).flatMap((g) => applicableSuggestions(g, true).map((s) => s.tag)));
    expect([...seen].sort()).toEqual([...SUGGESTION_TAGS].sort());
  });

  it("never shows the opponent's name while it is hidden, in any template, title, description or file name", () => {
    for (const [label, g] of Object.entries(GAMES)) {
      for (const text of everything(g, true)) {
        expect(mentionsName(text, OPPONENT), `${label}: ${text}`).toBe(false);
      }
    }
  });

  it('never shows your own name, with the switch on or off', () => {
    for (const [label, g] of Object.entries(GAMES)) {
      for (const hideName of [true, false]) {
        for (const text of everything(g, hideName)) {
          expect(mentionsName(text, ME), `${label}: ${text}`).toBe(false);
        }
      }
    }
  });

  it("names the opponent only when you let it", () => {
    const shown = everything(GAMES.atOneLife, false);
    expect(shown.some((text) => text.includes(`${OPPONENT} (Temur Battlecrier)`))).toBe(true);
    expect(youtubeTitle(GAMES.atOneLife, false)).toContain(`${OPPONENT}'s Temur Battlecrier`);
    // The file name never does.
    expect(shareFileBase(BASE.yourDeck, BASE.theirDeck, BASE.startedAt)).not.toMatch(/quillfeather/i);
  });

  it('leaves the product name alone in a note, whatever your Arena name', () => {
    const tapps = game({ playerName: 'Tapps', note: 'Tapps Tracker caught it; tapps forgot the trigger.' });
    expect(shareableNote(tapps, true)).toBe('Tapps Tracker caught it; me forgot the trigger.');
  });

  it('takes names out of your note: yours always, theirs while hidden', () => {
    expect(shareableNote(GAMES.note, true)).toBe('My opponent played around everything; me missed lethal on turn 9 <again>.');
    expect(shareableNote(GAMES.note, false)).toContain(OPPONENT);
    expect(shareableNote(GAMES.note, false)).not.toMatch(/brightmoor/i);
  });
});

describe('share text rules', () => {
  it('writes the approved X suggestions for a win at 1 life', () => {
    expect(suggestions(BASE, true)).toEqual([
      {
        tag: 'At 1 life',
        text: "Won at 1 life. It doesn't get closer than that: Kanister Artifacts vs Temur Battlecrier, 14 turns, on the draw, after a mulligan.",
      },
      { tag: 'Watch it', text: "14 turns of Kanister Artifacts vs Temur Battlecrier, on the draw. Here's the whole game." },
      {
        tag: 'Recap',
        text: 'Won with Kanister Artifacts vs Temur Battlecrier in Ranked Standard: 14 turns, on the draw, after a mulligan. They conceded at 9 life; I was on 1.',
      },
    ]);
  });

  it('writes the approved YouTube title and description', () => {
    expect(youtubeTitle(BASE, true)).toBe('Kanister Artifacts vs Temur Battlecrier: won at 1 life | MTG Arena Standard Ranked');
    expect(youtubeDescription(BASE, true)).toBe(
      [
        'Won with Kanister Artifacts vs Temur Battlecrier in Ranked Standard, on the draw, after a mulligan.',
        '14 turns in 5 minutes. Final life: 1 to 9. They conceded.',
        '',
        'Tracked with Tapps Tracker · https://tappstracker.com',
        '#MTGArena',
      ].join('\n'),
    );
  });

  it('puts your note first, says Casual for unranked queues and On the play / On the draw', () => {
    expect(suggestions(GAMES.note, true)[0].tag).toBe('Your note');
    for (const g of Object.values(GAMES)) {
      for (const text of everything(g, false)) {
        expect(text).not.toMatch(/unranked/i);
        expect(text).not.toMatch(/\(X\)/);
        expect(text).not.toMatch(/went first|on play\b|on draw\b/i);
      }
    }
    expect(suggestions(GAMES.casualBo3, true).at(-1)?.text).toContain('in Casual Standard BO3, game 2 of 3:');
    expect(youtubeTitle(GAMES.casualBo3, true)).toContain('| MTG Arena Standard Casual BO3');
    expect(shareSummary(GAMES.casualBo3).format).toBe('Standard BO3 · Casual · Game 2 of 3');
    expect(suggestions(GAMES.overkill, true).at(-1)?.text).toContain(', on the play.');
    expect(suggestions(BASE, true).at(-1)?.text).toContain(', on the draw,');
  });

  it('offers the video only when the game has a replay', () => {
    expect(applicableSuggestions(GAMES.noReplay, true).map((s) => s.tag)).toEqual(['Recap']);
    for (const text of everything(GAMES.noReplay, true)) expect(text).not.toMatch(/whole game/i);
  });

  it('is true to the game: no claim the data does not hold', () => {
    // Unknown result, turns, life and turn order: nothing invented.
    const unknown = applicableSuggestions(GAMES.unknown, true).map((s) => s.text);
    expect(unknown).toEqual([
      'Played Kanister Artifacts vs Temur Battlecrier in Ranked Standard. The result was not recorded.',
      "Kanister Artifacts vs Temur Battlecrier. Here's the whole game.",
    ]);
    expect(shareSummary(GAMES.unknown).result).toBe('Result not recorded');
    for (const text of [...unknown, youtubeDescription(GAMES.unknown, true)]) expect(text).not.toMatch(/\bnull\b|undefined|NaN/);
    // A draw is a draw.
    for (const text of everything(GAMES.draw, true)) expect(text).not.toMatch(/\b(Won|Lost)\b/);
    // The tracker's older combined reasons are said as stored, "conceded or ...", like the report.
    expect(suggestions(GAMES.leftWin, true).at(-1)?.text).toContain('They conceded or disconnected at 4 life; I was on 18.');
    expect(youtubeDescription(GAMES.longLoss, true)).toContain('I conceded or left the game.');
    expect(suggestions(GAMES.onTime, true).map((s) => s.tag)).toContain('On time');
    expect(suggestions(GAMES.fast, true)[0].text).toBe('Over on turn 5, in about a minute: Kanister Artifacts vs Temur Battlecrier, and they conceded.');
    expect(youtubeDescription(GAMES.decked, true)).toContain('I drew from an empty library.');
    expect(suggestions(GAMES.poisoned, true)[0].text).toBe(
      'Poisoned out on turn 11: I got 10 poison counters from Temur Battlecrier. Lost with Kanister Artifacts, still at 6 life.',
    );
    expect(suggestions(GAMES.onTime, true).find((s) => s.tag === 'On time')?.text).toBe(
      'Win on turn 9: they timed out at 1 life. Kanister Artifacts vs Temur Battlecrier.',
    );
  });

  it('names limited pools by event and set, and handles Brawl', () => {
    expect(suggestions(GAMES.sealed, true).at(-1)?.text).toBe(
      'Won with my TRK Sealed deck vs Selesnya: 17 turns, on the draw, after a mulligan. They conceded at -5 life; I was on 20.',
    );
    expect(youtubeTitle(GAMES.sealed, true)).toBe('TRK Sealed vs Selesnya: took them to -5 | MTG Arena');
    expect(shareSummary(GAMES.sealed)).toEqual({ result: 'Win', decks: 'Sealed Deck vs Selesnya', format: 'Sealed · TRK', turns: '17 turns' });
    expect(suggestions(GAMES.brawl, true).at(-1)?.text).toContain('Bella Tokens vs my opponent in Brawl');
    expect(youtubeTitle(GAMES.rankedBrawl, true)).toBe('My deck vs Mono-Red: won at 1 life | MTG Arena Brawl Ranked');
  });

  it('never mocks the opponent', () => {
    const mocking = /\b(lol|lmao|noob|trash|garbage|clown|idiot|stupid|ez|easy|bad|scrub|rekt|owned|destroyed|crushed|salty)\b/i;
    for (const g of Object.values(GAMES)) {
      if (g.note) continue;
      for (const text of everything(g, false)) expect(text).not.toMatch(mocking);
    }
  });

  it('keeps titles within YouTube’s limit and never writes < or >', () => {
    const long = game({ yourDeck: 'An Extremely Long Deck Name That Keeps Going'.repeat(2), theirDeck: 'Another Very Long Opposing Deck Name Indeed' });
    const title = youtubeTitle(long, false);
    expect(Array.from(title).length).toBeLessThanOrEqual(YOUTUBE_TITLE_LIMIT);
    expect(title.endsWith('…')).toBe(true);
    const angled = game({ yourDeck: '<Tempo>', note: 'a <b> note' });
    for (const text of [youtubeTitle(angled, true), youtubeDescription(angled, true)]) expect(text).not.toMatch(/[<>]/);
  });
});

describe('share game facts', () => {
  it('reads the game page payload', () => {
    const detail = {
      game: {
        game_id: 'g9',
        outcome: 'loss',
        outcome_reason: 'You reached 0 life',
        format_label: 'Standard Best-of-1 (Unranked)',
        total_turns: 10,
        duration_seconds: 275,
        started_at: '2026-10-27T00:49:09',
      },
      player: { role: 'player', deck_name: 'Kanister Artifacts (X)', went_first: 1, mulligans: 0, ending_life: -1, display_name: ME },
      opponent: { role: 'opponent', display_name: OPPONENT, deck_label: null, color_label: 'Rakdos', colors: 'BR', ending_life: 19 },
      life_curve: [
        { turn_number: 1, player_life: 20, opponent_life: 20 },
        { turn_number: 9, player_life: 4, opponent_life: 19 },
      ],
      annotation: { game_id: 'g9', note: '  Three burn spells in a row.  ', tags: [] },
    } as unknown as GameDetail;
    expect(shareGameFromDetail(detail)).toMatchObject({
      outcome: 'loss',
      wentFirst: true,
      theirDeck: 'Rakdos',
      opponentName: OPPONENT,
      playerName: ME,
      yourLife: -1,
      theirLife: 19,
      yourLowestLife: -1,
      note: 'Three burn spells in a row.',
    });
  });

  it('reads formats', () => {
    expect(formatInfo('Standard Best-of-1 (Ranked)')).toMatchObject({ short: 'Standard BO1 · Ranked', phrase: 'Ranked Standard' });
    expect(formatInfo('Standard Best-of-1 (Unranked)')).toMatchObject({ short: 'Standard BO1 · Casual', phrase: 'Casual Standard' });
    expect(formatInfo('Premier Draft - MSH')).toMatchObject({ short: 'Premier Draft · MSH', limited: { kind: 'Premier Draft', set: 'MSH' } });
    expect(formatInfo('Qualifier Play In Bo1 Timeless')).toMatchObject({ short: 'Qualifier Play In Bo1 Timeless', limited: null });
  });
});
